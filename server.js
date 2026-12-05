const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Phục vụ các file tĩnh trong thư mục public
app.use(express.static(path.join(__dirname, 'public')));

// ==========================================
// 1. CÀI ĐẶT CƠ CHẾ SEMAPHORE & MUTEX (FIFO)
// ==========================================
class CountingSemaphore {
    constructor(initialCount, name) {
        this.count = initialCount;
        this.name = name;
        this.waitQueue = []; // Hàng đợi FIFO lưu các tiến trình bị block
    }

    // Thao tác P() / wait() / down()
    async wait(actorName) {
        if (this.count > 0) {
            this.count--;
            broadcastState();
            return;
        }
        // Nếu count == 0, đưa vào hàng đợi FIFO và tạm dừng tiến trình
        logEvent(`[${this.name}] ${actorName} đang đợi (blocked)...`, 'warn');
        await new Promise(resolve => this.waitQueue.push(resolve));
    }

    // Thao tác V() / signal() / up()
    signal(actorName) {
        if (this.waitQueue.length > 0) {
            // Đánh thức tiến trình đầu tiên trong hàng đợi FIFO
            const nextResolve = this.waitQueue.shift();
            nextResolve();
        } else {
            this.count++;
        }
        broadcastState();
    }
}

class Mutex {
    constructor(name) {
        this.sem = new CountingSemaphore(1, name);
    }
    async lock(actorName) {
        await this.sem.wait(actorName);
    }
    unlock(actorName) {
        this.sem.signal(actorName);
    }
}

// ==========================================
// 2. TRẠNG THÁI BÀI TOÁN SLEEPING BARBER
// ==========================================
let MAX_CHAIRS = 4;               // Số ghế chờ tối đa
let freeSeats = MAX_CHAIRS;       // Số ghế trống hiện tại
let waitingQueue = [];            // Mảng FIFO lưu thông tin khách đang ngồi ghế chờ
let barberState = 'SLEEPING';     // 'SLEEPING' | 'CUTTING'
let currentCustomer = null;       // Khách đang cắt tóc
let customerIdCounter = 1;
let haircutDuration = 3500;       // Thời gian cắt tóc (ms)
let isRunning = true;

// Khởi tạo 2 Semaphore và 1 Mutex chuẩn theo lý thuyết HĐH
let customersSem = new CountingSemaphore(0, 'Sem_Customers'); // Đếm số khách đang chờ
let barberSem = new CountingSemaphore(0, 'Sem_Barber');       // Báo hiệu thợ cắt tóc sẵn sàng
let accessSeatsMutex = new Mutex('Mutex_Seats');              // Bảo vệ biến freeSeats & waitingQueue

// Hàm gửi log về Client
function logEvent(message, type = 'info') {
    const time = new Date().toLocaleTimeString('vi-VN');
    io.emit('log', { time, message, type });
}

// Hàm đồng bộ toàn bộ trạng thái hệ thống về Client
function broadcastState() {
    io.emit('stateUpdate', {
        maxChairs: MAX_CHAIRS,
        freeSeats,
        waitingQueue,
        barberState,
        currentCustomer,
        semaphores: {
            customers: customersSem.count,
            customersBlocked: customersSem.waitQueue.length,
            barber: barberSem.count,
            barberBlocked: barberSem.waitQueue.length,
            mutex: accessSeatsMutex.sem.count
        }
    });
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// ==========================================
// 3. TIẾN TRÌNH THỢ CẮT TÓC (BARBER THREAD)
// ==========================================
async function barberProcess() {
    while (isRunning) {
        if (customersSem.count === 0) {
            barberState = 'SLEEPING';
            currentCustomer = null;
            broadcastState();
            logEvent('💤 Không có khách. Thợ cắt tóc đi ngủ (wait(Customers))...', 'system');
        }

        // 1. Đợi có khách (nếu count = 0 sẽ ngủ tại đây)
        await customersSem.wait('Barber');

        // 2. Xin khóa Mutex để truy cập hàng đợi ghế chờ
        await accessSeatsMutex.lock('Barber');

        // 3. Lấy khách đầu tiên theo chuẩn FIFO và tăng ghế trống
        freeSeats++;
        const nextCustomer = waitingQueue.shift();
        currentCustomer = nextCustomer;
        barberState = 'CUTTING';
        
        logEvent(`Thợ gọi ${nextCustomer.name} (FIFO) vào ghế cắt. Ghế trống: ${freeSeats}/${MAX_CHAIRS}`, 'success');
        
        // 4. Báo hiệu thợ đã sẵn sàng và mở khóa Mutex
        barberSem.signal('Barber');
        accessSeatsMutex.unlock('Barber');

        // 5. Thực hiện cắt tóc (Critical Section ngoài Mutex)
        await sleep(haircutDuration);
        logEvent(`Đã cắt xong cho ${nextCustomer.name}.`, 'info');
        currentCustomer = null;
        broadcastState();
    }
}

// ==========================================
// 4. TIẾN TRÌNH KHÁCH HÀNG (CUSTOMER THREAD)
// ==========================================
async function customerArrives() {
    const customer = {
        id: customerIdCounter++,
        name: `Khách #${customerIdCounter - 1}`,
        color: `hsl(${Math.floor(Math.random() * 360)}, 75%, 55%)`
    };

    logEvent(`${customer.name} bước vào tiệm...`, 'info');

    // 1. Xin khóa Mutex để kiểm tra ghế trống
    await accessSeatsMutex.lock(customer.name);

    if (freeSeats > 0) {
        // 2a. Còn ghế trống -> Ngồi vào hàng đợi FIFO
        freeSeats--;
        waitingQueue.push(customer);
        logEvent(`${customer.name} ngồi vào ghế chờ (FIFO). Ghế trống còn: ${freeSeats}/${MAX_CHAIRS}`, 'info');
        broadcastState();

        // Đánh thức thợ cắt tóc & nhả khóa Mutex
        customersSem.signal(customer.name);
        accessSeatsMutex.unlock(customer.name);

        // Đợi tới lượt thợ gọi
        await barberSem.wait(customer.name);
    } else {
        // 2b. Hết ghế -> Nhả khóa Mutex và rời đi
        logEvent(`Hết ghế chờ! ${customer.name} bỏ về (unlock Mutex).`, 'error');
        accessSeatsMutex.unlock(customer.name);
        io.emit('customerLeft', customer);
    }
}

// ==========================================
// 5. KẾT NỐI SOCKET.IO & ĐIỀU KHIỂN
// ==========================================
io.on('connection', (socket) => {
    broadcastState();

    socket.on('addCustomer', () => {
        customerArrives();
    });

    socket.on('addBurstCustomers', (count) => {
        for (let i = 0; i < count; i++) {
            setTimeout(() => customerArrives(), i * 300);
        }
    });

    socket.on('updateConfig', ({ chairs, speed }) => {
        if (chairs && chairs >= 1 && chairs <= 10) {
            const diff = chairs - MAX_CHAIRS;
            MAX_CHAIRS = chairs;
            freeSeats = Math.max(0, freeSeats + diff);
        }
        if (speed) {
            haircutDuration = speed;
        }
        logEvent(`Cập nhật cấu hình: ${MAX_CHAIRS} ghế chờ, thời gian cắt ${haircutDuration}ms`, 'system');
        broadcastState();
    });
    socket.on('addConcurrentCustomers', () => {
        logEvent('⚡ [RACE CONDITION] 2 khách hàng bước vào cửa tiệm CÙNG MỘT THỜI ĐIỂM!', 'warn');
        
        // Gọi 2 tiến trình đồng thời (không dùng setTimeout trễ như burst)
        // Cả 2 cùng gọi lock(Mutex) trong cùng 1 tick của Event Loop
        Promise.all([
            customerArrives(),
            customerArrives()
        ]);
    });
});

// Khởi động tiến trình thợ cắt tóc
barberProcess();

// Render yêu cầu lắng nghe trên biến môi trường process.env.PORT
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server đang chạy tại cổng ${PORT}`);
});
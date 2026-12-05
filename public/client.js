const socket = io();

// DOM Elements
const btnAddOne = document.getElementById('btnAddOne');
const btnAddConcurrent = document.getElementById('btnAddConcurrent');
const btnAddBurst = document.getElementById('btnAddBurst');
const btnAuto = document.getElementById('btnAuto');
const btnApply = document.getElementById('btnApply');
const btnClearLogs = document.getElementById('btnClearLogs');
const inputChairs = document.getElementById('inputChairs');
const inputSpeed = document.getElementById('inputSpeed');

const mutexVal = document.getElementById('mutexVal');
const semCustomersVal = document.getElementById('semCustomersVal');
const semBarberVal = document.getElementById('semBarberVal');
const freeSeatsVal = document.getElementById('freeSeatsVal');

const barberAvatar = document.getElementById('barberAvatar');
const barberStatusText = document.getElementById('barberStatusText');
const cuttingSlot = document.getElementById('cuttingSlot');
const chairsContainer = document.getElementById('chairsContainer');
const leftNotification = document.getElementById('leftNotification');
const logConsole = document.getElementById('logConsole');

let autoInterval = null;

// Sự kiện nút bấm
btnAddOne.addEventListener('click', () => socket.emit('addCustomer'));

btnAddConcurrent.addEventListener('click', () => {
    socket.emit('addConcurrentCustomers');
});

btnAddBurst.addEventListener('click', () => socket.emit('addBurstCustomers', 5));

btnAuto.addEventListener('click', () => {
    if (autoInterval) {
        clearInterval(autoInterval);
        autoInterval = null;
        btnAuto.textContent = 'Tự động sinh khách: TẮT';
        btnAuto.classList.remove('active');
    } else {
        autoInterval = setInterval(() => socket.emit('addCustomer'), 2000);
        btnAuto.textContent = 'Tự động sinh khách: BẬT';
        btnAuto.classList.add('active');
    }
});

btnApply.addEventListener('click', () => {
    socket.emit('updateConfig', {
        chairs: parseInt(inputChairs.value, 10),
        speed: parseInt(inputSpeed.value, 10)
    });
});

btnClearLogs.addEventListener('click', () => {
    logConsole.innerHTML = '';
});

// Nhận trạng thái cập nhật từ Server
socket.on('stateUpdate', (state) => {
    // 1. Cập nhật thông số Semaphore & Mutex
    const isUnlocked = state.semaphores.mutex === 1;
    mutexVal.textContent = isUnlocked ? '1 (UNLOCKED)' : '0 (LOCKED)';
    mutexVal.className = `value ${isUnlocked ? 'unlocked' : 'locked'}`;

    semCustomersVal.textContent = `${state.semaphores.customers} (Blocked: ${state.semaphores.customersBlocked})`;
    semBarberVal.textContent = `${state.semaphores.barber} (Blocked: ${state.semaphores.barberBlocked})`;
    freeSeatsVal.textContent = `${state.freeSeats} / ${state.maxChairs}`;

    // 2. Cập nhật trạng thái Thợ cắt tóc
    if (state.barberState === 'SLEEPING') {
        barberAvatar.className = 'barber sleeping';
        barberAvatar.querySelector('.icon').textContent = '💤';
        barberStatusText.textContent = 'Thợ đang ngủ...';
    } else {
        barberAvatar.className = 'barber cutting';
        barberAvatar.querySelector('.icon').textContent = '✂️';
        barberStatusText.textContent = 'Đang cắt tóc!';
    }

    if (state.currentCustomer) {
        cuttingSlot.innerHTML = `<span class="customer-badge" style="background:${state.currentCustomer.color}">${state.currentCustomer.name}</span>`;
    } else {
        cuttingSlot.innerHTML = `<span style="color:#64748b">Ghế cắt trống</span>`;
    }

    // 3. Render hàng đợi ghế chờ FIFO
    chairsContainer.innerHTML = '';
    for (let i = 0; i < state.maxChairs; i++) {
        const customer = state.waitingQueue[i];
        const chairDiv = document.createElement('div');
        chairDiv.className = `chair ${customer ? 'occupied' : ''}`;
        
        const label = i === 0 ? 'FIFO #1 (Kế tiếp)' : `Ghế #${i + 1}`;
        chairDiv.innerHTML = `<span class="index">${label}</span>`;

        if (customer) {
            chairDiv.innerHTML += `<span class="customer-badge" style="background:${customer.color}">${customer.name}</span>`;
        } else {
            chairDiv.innerHTML += `<span style="color:#475569; font-size:0.8rem">Trống</span>`;
        }
        chairsContainer.appendChild(chairDiv);
    }
});

// Thông báo khi khách bỏ về vì hết ghế
socket.on('customerLeft', (customer) => {
    leftNotification.textContent = `${customer.name} đã rời đi vì phòng chờ đầy!`;
    leftNotification.classList.remove('hidden');
    setTimeout(() => leftNotification.classList.add('hidden'), 3000);
});

// Ghi log tiến trình
socket.on('log', ({ time, message, type }) => {
    const line = document.createElement('div');
    line.className = `log-line ${type}`;
    line.textContent = `[${time}] ${message}`;
    logConsole.appendChild(line);
    logConsole.scrollTop = logConsole.scrollHeight;
});
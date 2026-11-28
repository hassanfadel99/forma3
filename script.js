document.addEventListener('DOMContentLoaded', () => {

    // =========================================================
    // إعدادات المقر ورابط Google Apps Script — جاهزة للعمل
    // =========================================================
    const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwfdwDc5a_L-O7H8l_7B55xgLQHXAGjfWN9FXl_Jkd9eS4bb26U9ySV9Iva-A-zRr0/exec';

    const HQ_CONFIG = {
        lat: 30.9365468,                  // خط العرض للمقر
        lng: 47.2650873,                  // خط الطول للمقر
        allowedRadiusMeters: 20,          // النطاق المسموح بالمتر (20 متر)
        maxAcceptableAccuracy: 150,       // أقصى خطأ مقبول لإشارة الـ GPS بالمتر
        sessionTimeoutMs: 5 * 60 * 1000,  // انتهاء صلاحية التحقق بعد 5 دقائق
        cooldownMs: 6 * 60 * 60 * 1000    // منع التكرار لمدة 6 ساعات
    };

    const LAST_SUBMIT_KEY = 'sharia_attendance_last_submit';
    const DEVICE_ID_KEY = 'sharia_attendance_device_id';

    let isLocationGranted = false;
    let verifiedTimestamp = null;

    // معادلة Haversine لحساب المسافة الدقيقة بالمتر
    function calculateDistanceMeters(lat1, lon1, lat2, lon2) {
        const R = 6371000;
        const toRad = deg => deg * (Math.PI / 180);
        const dLat = toRad(lat2 - lat1);
        const dLon = toRad(lon2 - lon1);
        const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return Math.round(R * c);
    }

    function getOrCreateDeviceId() {
        let id = localStorage.getItem(DEVICE_ID_KEY);
        if (!id) {
            id = 'DEV-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).substring(2, 8).toUpperCase();
            localStorage.setItem(DEVICE_ID_KEY, id);
        }
        return id;
    }

    function getCooldownRemaining() {
        const lastTime = Number(localStorage.getItem(LAST_SUBMIT_KEY) || 0);
        if (!lastTime) return 0;
        const remaining = HQ_CONFIG.cooldownMs - (Date.now() - lastTime);
        return remaining > 0 ? remaining : 0;
    }

    function formatRemainingTime(ms) {
        const hours = Math.floor(ms / (60 * 60 * 1000));
        const minutes = Math.ceil((ms % (60 * 60 * 1000)) / (60 * 1000));
        return `${hours} ساعة و ${minutes} دقيقة`;
    }

    // ==========================================
    // 1. نوافذ التنبيه
    // ==========================================
    const alertModal = document.getElementById('alertModal');
    const alertModalIcon = document.getElementById('alertModalIcon');
    const alertModalTitle = document.getElementById('alertModalTitle');
    const alertModalMessage = document.getElementById('alertModalMessage');
    const alertModalBadge = document.getElementById('alertModalBadge');
    const closeAlertModalBtn = document.getElementById('closeAlertModalBtn');

    function showAlertModal(title, message, badgeText = '', iconClass = 'fa-solid fa-location-pin-lock') {
        alertModalTitle.textContent = title;
        alertModalMessage.textContent = message;
        alertModalBadge.textContent = badgeText;
        alertModalIcon.className = iconClass;
        alertModal.classList.add('show');
    }

    closeAlertModalBtn?.addEventListener('click', () => {
        alertModal.classList.remove('show');
    });

    // ==========================================
    // 2. سحب معلومات الجهاز والـ IP صامتاً
    // ==========================================
    const deviceInfoInput = document.getElementById('deviceInfo');
    if (deviceInfoInput) {
        deviceInfoInput.value = `${navigator.userAgent} | Screen: ${screen.width}x${screen.height}`;
    }

    const deviceIdInput = document.getElementById('deviceId');
    if (deviceIdInput) {
        deviceIdInput.value = getOrCreateDeviceId();
    }

    const ipAddressInput = document.getElementById('ipAddress');
    if (ipAddressInput) {
        fetch('https://api.ipify.org?format=json')
            .then(res => res.json())
            .then(data => ipAddressInput.value = data.ip)
            .catch(() => ipAddressInput.value = 'غير متوفر');
    }

    // ==========================================
    // 3. تحديث التاريخ واليوم والوقت تلقائياً (ثابت للمستخدم)
    // ==========================================
    const dateDisplay = document.getElementById('dateDisplay');
    const dayDisplay = document.getElementById('dayDisplay');
    const timeDisplay = document.getElementById('timeDisplay');
    const daysArabic = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

    function updateLockedDateTime() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const dayNum = String(now.getDate()).padStart(2, '0');

        if (dateDisplay) dateDisplay.value = `${year}-${month}-${dayNum}`;
        if (dayDisplay) dayDisplay.value = daysArabic[now.getDay()];

        if (timeDisplay) {
            let hours = now.getHours();
            const minutes = String(now.getMinutes()).padStart(2, '0');
            const seconds = String(now.getSeconds()).padStart(2, '0');
            const period = hours >= 12 ? 'م' : 'ص';
            hours = hours % 12 || 12;
            timeDisplay.value = `${String(hours).padStart(2, '0')}:${minutes}:${seconds} ${period}`;
        }
    }

    updateLockedDateTime();
    setInterval(updateLockedDateTime, 1000);

    // ==========================================
    // 4. بوابة التحقق الجغرافي (20 متر) + فحص الـ 6 ساعات
    // ==========================================
    const gateScreen = document.getElementById('gateScreen');
    const mainFormScreen = document.getElementById('mainFormScreen');
    const gateLocationBtn = document.getElementById('gateLocationBtn');
    const userLatInput = document.getElementById('userLat');
    const userLngInput = document.getElementById('userLng');
    const gpsAccuracyInput = document.getElementById('gpsAccuracy');

    const locationHelpModal = document.getElementById('locationHelpModal');
    const closeHelpModalBtn = document.getElementById('closeHelpModalBtn');
    const defaultBtnHTML = '<i class="fa-solid fa-location-crosshairs"></i> <span class="btn-text">التحقق من الموقع والدخول</span>';

    function resetGateButton() {
        if (gateLocationBtn) {
            gateLocationBtn.innerHTML = defaultBtnHTML;
            gateLocationBtn.style.pointerEvents = 'auto';
        }
    }

    function returnToGate() {
        gateScreen.classList.remove('hidden');
        mainFormScreen.classList.add('hidden');
        isLocationGranted = false;
        verifiedTimestamp = null;
        if (userLatInput) userLatInput.value = '';
        if (userLngInput) userLngInput.value = '';
        if (gpsAccuracyInput) gpsAccuracyInput.value = '';
        resetGateButton();
    }

    if (gateLocationBtn) {
        gateLocationBtn.addEventListener('click', () => {
            // فحص مبدئي لمهلة الـ 6 ساعات على هذا الجهاز
            const remaining = getCooldownRemaining();
            if (remaining > 0) {
                showAlertModal(
                    'تم التسجيل مسبقاً',
                    'يُسمح بتسجيل الحضور مرة واحدة فقط كل 6 ساعات من هذا الجهاز.',
                    `الوقت المتبقي للتسجيل القادم: ${formatRemainingTime(remaining)}`,
                    'fa-solid fa-hourglass-half'
                );
                return;
            }

            if (!navigator.geolocation) {
                showAlertModal('غير مدعوم', 'عذراً، متصفحك لا يدعم ميزة تحديد الموقع الجغرافي.', '', 'fa-solid fa-triangle-exclamation');
                return;
            }

            const triggerBlockModal = () => {
                resetGateButton();
                isLocationGranted = false;
                locationHelpModal?.classList.add('show');
            };

            gateLocationBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span class="btn-text">جاري مطابقة موقع المقر...</span>';
            gateLocationBtn.style.pointerEvents = 'none';

            if (navigator.permissions && navigator.permissions.query) {
                navigator.permissions.query({ name: 'geolocation' }).then((result) => {
                    if (result.state === 'denied') triggerBlockModal();
                    result.onchange = function() {
                        if (this.state === 'denied') triggerBlockModal();
                    };
                }).catch(() => {});
            }

            navigator.geolocation.getCurrentPosition(
                (position) => {
                    const lat = position.coords.latitude;
                    const lng = position.coords.longitude;
                    const accuracy = Math.round(position.coords.accuracy || 0);
                    const distance = calculateDistanceMeters(lat, lng, HQ_CONFIG.lat, HQ_CONFIG.lng);

                    if (accuracy > HQ_CONFIG.maxAcceptableAccuracy) {
                        resetGateButton();
                        showAlertModal(
                            'إشارة الموقع ضعيفة',
                            'لا يمكن التحقق من تواجدك بدقة حالياً. يرجى تفعيل الموقع عالي الدقة (GPS) والمحاولة مجدداً.',
                            `دقة الإشارة الحالية: ±${accuracy} متر`,
                            'fa-solid fa-satellite-dish'
                        );
                        return;
                    }

                    if (distance > HQ_CONFIG.allowedRadiusMeters) {
                        resetGateButton();
                        const formattedDist = distance >= 1000
                            ? `${(distance / 1000).toFixed(2)} كم`
                            : `${distance} متر`;
                        showAlertModal(
                            'عذراً، أنت خارج نطاق المقر',
                            `لا يمكن فتح استمارة الحضور لأن موقعك الحالي يقع خارج النطاق المسموح لمكان العمل (${HQ_CONFIG.allowedRadiusMeters} متراً).`,
                            `تبعد عن المقر حالياً قرابة: ${formattedDist}`,
                            'fa-solid fa-location-pin-lock'
                        );
                        return;
                    }

                    // داخل نطاق الـ 20 متر: حفظ الإحداثيات وفتح الاستمارة
                    if (userLatInput) userLatInput.value = lat;
                    if (userLngInput) userLngInput.value = lng;
                    if (gpsAccuracyInput) gpsAccuracyInput.value = `±${accuracy} متر`;

                    isLocationGranted = true;
                    verifiedTimestamp = Date.now();

                    gateScreen.classList.add('hidden');
                    mainFormScreen.classList.remove('hidden');
                },
                () => {
                    triggerBlockModal();
                },
                { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
            );
        });
    }

    closeHelpModalBtn?.addEventListener('click', () => {
        locationHelpModal?.classList.remove('show');
    });

    // ==========================================
    // 5. القوائم المنسدلة الفردية (الاسم ونوع الدوام)
    // ==========================================
    const allDropdowns = document.querySelectorAll('.custom-dropdown');
    const singleDropdowns = document.querySelectorAll('.custom-dropdown.single-dropdown');

    singleDropdowns.forEach(dropdown => {
        const trigger = dropdown.querySelector('.dropdown-trigger');
        const selectedText = dropdown.querySelector('.selected-text');
        const hiddenInput = dropdown.querySelector('input[type="hidden"]');
        const items = dropdown.querySelectorAll('.dropdown-list li');
        const parentBox = dropdown.closest('.field-box');

        trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            allDropdowns.forEach(d => {
                if (d !== dropdown) {
                    d.classList.remove('active');
                    d.closest('.field-box')?.classList.remove('dropdown-open');
                }
            });
            dropdown.classList.toggle('active');
            parentBox?.classList.toggle('dropdown-open');

            if (dropdown.classList.contains('active') && dropdown.id === 'nameDropdown') {
                const searchInput = dropdown.querySelector('#nameSearch');
                if (searchInput) setTimeout(() => searchInput.focus(), 100);
            }
        });

        trigger.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                trigger.click();
            }
        });

        items.forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                const value = item.getAttribute('data-value');
                hiddenInput.value = value;
                selectedText.textContent = value;
                selectedText.classList.remove('placeholder');

                items.forEach(i => i.classList.remove('selected'));
                item.classList.add('selected');

                dropdown.classList.remove('active');
                parentBox?.classList.remove('dropdown-open', 'invalid');
            });
        });
    });

    const nameSearch = document.getElementById('nameSearch');
    const nameItems = document.querySelectorAll('#nameList li');
    if (nameSearch) {
        nameSearch.addEventListener('input', (e) => {
            const term = e.target.value.trim();
            nameItems.forEach(item => {
                const text = item.getAttribute('data-value');
                item.style.display = text.includes(term) ? 'flex' : 'none';
            });
        });
        nameSearch.addEventListener('click', (e) => e.stopPropagation());
    }

    document.addEventListener('click', () => {
        allDropdowns.forEach(d => {
            d.classList.remove('active');
            d.closest('.field-box')?.classList.remove('dropdown-open');
        });
    });

    // ==========================================
    // 6. الإرسال عبر fetch لقراءة رد السيرفر الحقيقي
    // ==========================================
    const form = document.getElementById('attendanceForm');
    const submitBtn = document.getElementById('submitBtn');
    const statusModal = document.getElementById('statusModal');
    const modalSuccessDesc = document.getElementById('modalSuccessDesc');
    const closeModalBtn = document.getElementById('closeModalBtn');

    function resetFormUI() {
        form.reset();
        if (nameSearch) {
            nameSearch.value = '';
            nameItems.forEach(item => item.style.display = 'flex');
        }
        singleDropdowns.forEach(d => {
            d.querySelector('input[type="hidden"]').value = '';
            const txt = d.querySelector('.selected-text');
            txt.textContent = d.id === 'nameDropdown' ? 'اختر اسمك من القائمة...' : 'اختر نوع الدوام...';
            txt.classList.add('placeholder');
            d.querySelectorAll('li').forEach(li => li.classList.remove('selected'));
        });
        updateLockedDateTime();
    }

    form.addEventListener('submit', async function(e) {
        e.preventDefault();

        // التحقق من عدم انتهاء صلاحية التحقق الجغرافي
        if (!isLocationGranted || !verifiedTimestamp || (Date.now() - verifiedTimestamp > HQ_CONFIG.sessionTimeoutMs)) {
            returnToGate();
            showAlertModal(
                'انتهت صلاحية الجلسة',
                'انتهت صلاحية التحقق من موقعك، يرجى إعادة التحقق من تواجدك داخل المقر قبل الإرسال.',
                'إجراء أمني لحماية سجل الحضور',
                'fa-solid fa-clock'
            );
            return;
        }

        // التحقق من اختيار الاسم ونوع الدوام
        let isValid = true;
        const requiredInputs = form.querySelectorAll('[required]');
        requiredInputs.forEach(input => {
            if (!input.value.trim()) {
                isValid = false;
                input.closest('.field-box')?.classList.add('invalid');
            }
        });

        if (!isValid) {
            const firstInvalid = form.querySelector('.field-box.invalid');
            firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        const btnText = submitBtn.querySelector('.btn-text');
        if (btnText) btnText.textContent = 'جاري التحقق وتوثيق الحضور...';
        submitBtn.disabled = true;

        try {
            const payload = new URLSearchParams(new FormData(form));
            const response = await fetch(SCRIPT_URL, {
                method: 'POST',
                body: payload
            });

            const result = await response.json();

            if (result.status === 'success') {
                // حفظ وقت الإرسال محلياً لمنع التكرار 6 ساعات
                localStorage.setItem(LAST_SUBMIT_KEY, String(Date.now()));
                if (modalSuccessDesc) {
                    modalSuccessDesc.textContent = result.message || 'تم تسجيل حضورك بنجاح.';
                }
                statusModal?.classList.add('show');
                resetFormUI();
                returnToGate();
            } else {
                showAlertModal(
                    'تعذّر تسجيل الحضور',
                    result.message || 'رفض النظام عملية التسجيل.',
                    'حماية منع التكرار والموقع',
                    'fa-solid fa-shield-xmark'
                );
            }
        } catch (err) {
            showAlertModal(
                'خطأ في الاتصال',
                'تعذّر الاتصال بخادم الحضور، تأكد من اتصال الإنترنت وحاول مرة أخرى.',
                '',
                'fa-solid fa-wifi'
            );
        } finally {
            if (btnText) btnText.textContent = 'تأكيد وتسجيل الحضور';
            submitBtn.disabled = false;
        }
    });

    closeModalBtn?.addEventListener('click', () => {
        statusModal?.classList.remove('show');
    });
});
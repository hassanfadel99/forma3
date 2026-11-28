document.addEventListener('DOMContentLoaded', () => {

    // =========================================================
    // إعدادات المواقع المسموحة ورابط Google Apps Script
    // =========================================================
    const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwfdwDc5a_L-O7H8l_7B55xgLQHXAGjfWN9FXl_Jkd9eS4bb26U9ySV9Iva-A-zRr0/exec';

    const ALLOWED_LOCATIONS = [
        // 1. المقر الرئيسي (ثابت)
        { name: 'المقر الرئيسي', lat: 30.9365468, lng: 47.2650873, radius: 20 },

        // 2. موقع البيت المؤقت للتجربة (احذف هذا السطر فقط بعد انتهاء التجربة)
        { name: 'موقع التجربة المؤقت', lat: 30.9393104, lng: 47.2705570, radius: 100 }
    ];

    const HQ_CONFIG = {
        maxAcceptableAccuracy: 200,       // أقصى خطأ مقبول لإشارة الـ GPS بالمتر
        sessionTimeoutMs: 5 * 60 * 1000,  // انتهاء صلاحية التحقق بعد 5 دقائق
        cooldownMs: 6 * 60 * 60 * 1000    // منع التكرار لمدة 6 ساعات
    };

    const LAST_SUBMIT_KEY = 'sharia_attendance_last_submit';
    const DEVICE_ID_KEY = 'sharia_attendance_device_id';

    let isLocationGranted = false;
    let verifiedTimestamp = null;
    let activeCameraStream = null;
    let capturedSelfieData = '';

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

    // فحص التواجد داخل أي موقع من المواقع المسموحة
    function checkAllowedLocations(userLat, userLng) {
        let matched = null;
        let minDistance = Infinity;

        for (const loc of ALLOWED_LOCATIONS) {
            const dist = calculateDistanceMeters(userLat, userLng, loc.lat, loc.lng);
            if (dist < minDistance) minDistance = dist;
            if (dist <= loc.radius) {
                matched = { location: loc, distance: dist };
                break;
            }
        }
        return { matched, minDistance };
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
    // 3. تحديث التاريخ واليوم والوقت تلقائياً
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
    // 4. إدارة الشاشات والكاميرا الحية (التحقق البشري)
    // ==========================================
    const gateScreen = document.getElementById('gateScreen');
    const selfieScreen = document.getElementById('selfieScreen');
    const mainFormScreen = document.getElementById('mainFormScreen');

    const cameraVideo = document.getElementById('cameraVideo');
    const selfiePreview = document.getElementById('selfiePreview');
    const selfieCanvas = document.getElementById('selfieCanvas');
    const cameraFaceGuide = document.getElementById('cameraFaceGuide');
    const cameraLiveBadge = document.getElementById('cameraLiveBadge');
    const cameraErrorBox = document.getElementById('cameraErrorBox');
    const cameraErrorText = document.getElementById('cameraErrorText');

    const captureActions = document.getElementById('captureActions');
    const confirmActions = document.getElementById('confirmActions');
    const captureSelfieBtn = document.getElementById('captureSelfieBtn');
    const retryCameraBtn = document.getElementById('retryCameraBtn');
    const confirmSelfieBtn = document.getElementById('confirmSelfieBtn');
    const retakeSelfieBtn = document.getElementById('retakeSelfieBtn');
    const changeSelfieBtn = document.getElementById('changeSelfieBtn');
    const formSelfieThumb = document.getElementById('formSelfieThumb');
    const selfieImageInput = document.getElementById('selfieImageInput');

    function stopCameraStream() {
        if (activeCameraStream) {
            activeCameraStream.getTracks().forEach(track => track.stop());
            activeCameraStream = null;
        }
        if (cameraVideo) {
            cameraVideo.srcObject = null;
        }
    }

    async function startFrontCamera() {
        stopCameraStream();
        capturedSelfieData = '';

        selfiePreview.classList.add('hidden');
        cameraVideo.classList.remove('hidden');
        cameraFaceGuide.classList.remove('hidden');
        cameraLiveBadge.classList.remove('hidden');
        cameraErrorBox.classList.add('hidden');
        captureActions.classList.remove('hidden');
        confirmActions.classList.add('hidden');
        retryCameraBtn.classList.add('hidden');
        captureSelfieBtn.disabled = true;

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            cameraLiveBadge.classList.add('hidden');
            cameraFaceGuide.classList.add('hidden');
            cameraErrorText.textContent = 'متصفحك لا يدعم تشغيل الكاميرا المباشرة. يرجى فتح الرابط عبر Safari أو Chrome.';
            cameraErrorBox.classList.remove('hidden');
            retryCameraBtn.classList.remove('hidden');
            return;
        }

        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { ideal: 'user' },
                    width: { ideal: 720 },
                    height: { ideal: 960 }
                },
                audio: false
            });

            activeCameraStream = stream;
            cameraVideo.srcObject = stream;
            await cameraVideo.play();
            captureSelfieBtn.disabled = false;
        } catch (err) {
            cameraLiveBadge.classList.add('hidden');
            cameraFaceGuide.classList.add('hidden');
            cameraErrorText.textContent = 'لم يتم السماح بتشغيل الكاميرا. يرجى منح إذن الكاميرا للمتصفح لإكمال التحقق البشري.';
            cameraErrorBox.classList.remove('hidden');
            retryCameraBtn.classList.remove('hidden');
        }
    }

    function openSelfieStep() {
        gateScreen.classList.add('hidden');
        mainFormScreen.classList.add('hidden');
        selfieScreen.classList.remove('hidden');
        startFrontCamera();
    }

    captureSelfieBtn?.addEventListener('click', () => {
        if (!activeCameraStream || !cameraVideo.videoWidth) return;

        const maxWidth = 640;
        const scale = Math.min(1, maxWidth / cameraVideo.videoWidth);
        const targetWidth = Math.round(cameraVideo.videoWidth * scale);
        const targetHeight = Math.round(cameraVideo.videoHeight * scale);

        selfieCanvas.width = targetWidth;
        selfieCanvas.height = targetHeight;

        const ctx = selfieCanvas.getContext('2d');
        ctx.drawImage(cameraVideo, 0, 0, targetWidth, targetHeight);

        capturedSelfieData = selfieCanvas.toDataURL('image/jpeg', 0.75);

        selfiePreview.src = capturedSelfieData;
        selfiePreview.classList.remove('hidden');
        cameraVideo.classList.add('hidden');
        cameraFaceGuide.classList.add('hidden');
        cameraLiveBadge.classList.add('hidden');

        captureActions.classList.add('hidden');
        confirmActions.classList.remove('hidden');

        stopCameraStream();
    });

    retakeSelfieBtn?.addEventListener('click', () => {
        startFrontCamera();
    });

    retryCameraBtn?.addEventListener('click', () => {
        startFrontCamera();
    });

    confirmSelfieBtn?.addEventListener('click', () => {
        if (!capturedSelfieData) return;
        selfieImageInput.value = capturedSelfieData;
        if (formSelfieThumb) formSelfieThumb.src = capturedSelfieData;

        selfieScreen.classList.add('hidden');
        mainFormScreen.classList.remove('hidden');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    changeSelfieBtn?.addEventListener('click', () => {
        openSelfieStep();
    });

    // ==========================================
    // 5. البوابة الجغرافية + فحص مهلة الـ 6 ساعات
    // ==========================================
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
        stopCameraStream();
        gateScreen.classList.remove('hidden');
        selfieScreen.classList.add('hidden');
        mainFormScreen.classList.add('hidden');

        isLocationGranted = false;
        verifiedTimestamp = null;
        capturedSelfieData = '';

        if (selfieImageInput) selfieImageInput.value = '';
        if (userLatInput) userLatInput.value = '';
        if (userLngInput) userLngInput.value = '';
        if (gpsAccuracyInput) gpsAccuracyInput.value = '';
        resetGateButton();
    }

    if (gateLocationBtn) {
        gateLocationBtn.addEventListener('click', () => {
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
                    const { matched } = checkAllowedLocations(lat, lng);

                    if (accuracy > HQ_CONFIG.maxAcceptableAccuracy) {
                        resetGateButton();
                        showAlertModal(
                            'إشارة الموقع ضعيفة',
                            'لا يمكن التحقق من تواجدك بدقة حالياً. يرجى تفعيل الموقع عالي الدقة (GPS) والمحاولة مجدداً.',
                            'يرجى المحاولة في مكان مفتوح أو قريب من النوافذ',
                            'fa-solid fa-satellite-dish'
                        );
                        return;
                    }

                    if (!matched) {
                        resetGateButton();
                        showAlertModal(
                            'عذراً، أنت خارج نطاق المقر',
                            'لا يمكن فتح استمارة الحضور لأن موقعك الحالي يقع خارج النطاق المسموح لمكان العمل.',
                            'يرجى التواجد داخل المقر والمحاولة مجدداً',
                            'fa-solid fa-location-pin-lock'
                        );
                        return;
                    }

                    if (userLatInput) userLatInput.value = lat;
                    if (userLngInput) userLngInput.value = lng;
                    if (gpsAccuracyInput) gpsAccuracyInput.value = `±${accuracy} متر`;

                    isLocationGranted = true;
                    verifiedTimestamp = Date.now();

                    openSelfieStep();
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
    // 6. القوائم المنسدلة الفردية (الاسم ونوع الدوام)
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
    // 7. الإرسال وقراءة رد السيرفر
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

        if (!selfieImageInput.value) {
            openSelfieStep();
            return;
        }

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
        if (btnText) btnText.textContent = 'جاري رفع الصورة وتوثيق الحضور...';
        submitBtn.disabled = true;

        try {
            const payload = new URLSearchParams(new FormData(form));
            const response = await fetch(SCRIPT_URL, {
                method: 'POST',
                body: payload
            });

            const result = await response.json();

            if (result.status === 'success') {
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
                    'حماية سجل الحضور',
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

    window.addEventListener('beforeunload', () => {
        stopCameraStream();
    });
});
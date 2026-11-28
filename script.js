// =========================================================
// إعدادات السكربت (إحداثيات واحدة فقط + نطاق 50 متر)
// =========================================================
const SPREADSHEET_ID = '1EtkzY_QYrvYunXAgnOgRXm6MUjVVxHnCv8egi42881Q';
const SHEET_NAME = '';
const DRIVE_FOLDER_NAME = 'صور_سجل_الحضور_التجمع';

const HQ_LAT = 30.9393104;
const HQ_LNG = 47.2705570;
const ALLOWED_RADIUS_METERS = 50;
const COOLDOWN_HOURS = 6;
const TIMEZONE = 'Asia/Baghdad';

const HEADERS = [
  'الاسم الثلاثي',
  'نوع الدوام',
  'التاريخ',
  'اليوم',
  'الوقت',
  'صورة التحقق (سيلفي)',
  'المسافة عن المقر',
  'دقة الإشارة (GPS)',
  'رابط الموقع الجغرافي',
  'معرف الجهاز',
  'عنوان IP',
  'معلومات الجهاز',
  'الطابع الزمني (MS)'
];

function authorizeDriveAndSetup() {
  const sheet = getTargetSheet();
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    const headerRange = sheet.getRange(1, 1, 1, HEADERS.length);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#0b4f4a');
    headerRange.setFontColor('#ffffff');
    headerRange.setHorizontalAlignment('center');
    sheet.setFrozenRows(1);
    sheet.setRightToLeft(true);
  }
  getOrCreatePhotoFolder();
}

function getTargetSheet() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  return SHEET_NAME ? ss.getSheetByName(SHEET_NAME) : ss.getSheets()[0];
}

function getOrCreatePhotoFolder() {
  const folders = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(DRIVE_FOLDER_NAME);
}

function saveSelfieToDrive(base64Data, fullName, serverDate, serverTime) {
  const folder = getOrCreatePhotoFolder();
  const cleanBase64 = base64Data.replace(/^data:image\/\w+;base64,/, '');
  const decodedBytes = Utilities.base64Decode(cleanBase64);
  const safeTime = serverTime.replace(/[:\s]/g, '-');
  const fileName = `${serverDate}_${fullName}_${safeTime}.jpg`;
  const blob = Utilities.newBlob(decodedBytes, 'image/jpeg', fileName);

  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getUrl();
}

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

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    const p = e.parameter || {};
    const fullName = (p.fullName || '').trim();
    const attendanceType = (p.attendanceType || '').trim();
    const selfieImage = (p.selfieImage || '').trim();
    const userLat = parseFloat(p.userLat);
    const userLng = parseFloat(p.userLng);
    const gpsAccuracy = (p.gpsAccuracy || 'غير متوفر').trim();
    const deviceId = (p.deviceId || '').trim();
    const ipAddress = (p.ipAddress || 'غير متوفر').trim();
    const deviceInfo = (p.deviceInfo || 'غير متوفر').trim();

    if (!fullName || !attendanceType) {
      return jsonResponse({
        status: 'error',
        message: 'يرجى اختيار الاسم الثلاثي ونوع الدوام.'
      });
    }

    if (!selfieImage || !selfieImage.startsWith('data:image/')) {
      return jsonResponse({
        status: 'error',
        message: 'عذراً، يجب التقاط صورة التحقق البشري (السيلفي) لإتمام تسجيل الحضور.'
      });
    }

    if (isNaN(userLat) || isNaN(userLng)) {
      return jsonResponse({
        status: 'error',
        message: 'تعذّر التحقق من إحداثيات موقعك الجغرافي.'
      });
    }

    const serverDistance = calculateDistanceMeters(userLat, userLng, HQ_LAT, HQ_LNG);
    if (serverDistance > ALLOWED_RADIUS_METERS) {
      return jsonResponse({
        status: 'error',
        message: 'عذراً، تم رفض التسجيل لأن موقعك الحالي يقع خارج نطاق المقر المسموح.'
      });
    }

    const sheet = getTargetSheet();
    if (sheet.getLastRow() === 0) {
      authorizeDriveAndSetup();
    }

    const now = new Date();
    const nowMs = now.getTime();
    const cooldownMs = COOLDOWN_HOURS * 60 * 60 * 1000;
    const lastRow = sheet.getLastRow();

    if (lastRow > 1) {
      const data = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
      for (let i = data.length - 1; i >= 0; i--) {
        const rowName = String(data[i][0] || '').trim();
        const rowDeviceId = String(data[i][9] || '').trim();
        const rowTimeMs = Number(data[i][12] || 0);

        if (!rowTimeMs) continue;
        const diffMs = nowMs - rowTimeMs;

        if (diffMs >= cooldownMs) break;

        if (rowName === fullName || (deviceId && rowDeviceId === deviceId)) {
          const remainingMs = cooldownMs - diffMs;
          const remHours = Math.floor(remainingMs / (60 * 60 * 1000));
          const remMinutes = Math.ceil((remainingMs % (60 * 60 * 1000)) / (60 * 1000));
          const reason = rowName === fullName
            ? `تم تسجيل حضور باسم (${fullName}) مسبقاً.`
            : 'تم تسجيل حضور من هذا الجهاز مسبقاً خلال آخر 6 ساعات.';

          return jsonResponse({
            status: 'error',
            message: `${reason} يمكنك الإرسال مجدداً بعد ${remHours} ساعة و ${remMinutes} دقيقة.`
          });
        }
      }
    }

    const serverDate = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM-dd');
    const serverTimeRaw = Utilities.formatDate(now, TIMEZONE, 'hh:mm:ss a');
    const serverTime = serverTimeRaw.replace('AM', 'ص').replace('PM', 'م');

    const dayNumber = parseInt(Utilities.formatDate(now, TIMEZONE, 'u'), 10);
    const daysMap = {
      1: 'الإثنين',
      2: 'الثلاثاء',
      3: 'الأربعاء',
      4: 'الخميس',
      5: 'الجمعة',
      6: 'السبت',
      7: 'الأحد'
    };
    const serverDay = daysMap[dayNumber] || '';
    const mapLink = `https://www.google.com/maps/search/?api=1&query=${userLat},${userLng}`;

    const selfieUrl = saveSelfieToDrive(selfieImage, fullName, serverDate, serverTime);

    sheet.appendRow([
      fullName,
      attendanceType,
      serverDate,
      serverDay,
      serverTime,
      selfieUrl,
      `${serverDistance} متر`,
      gpsAccuracy,
      mapLink,
      deviceId,
      ipAddress,
      deviceInfo,
      nowMs
    ]);

    return jsonResponse({
      status: 'success',
      message: `تم تسجيل الحضور وتوثيق الصورة بنجاح بتاريخ ${serverDate} الساعة ${serverTime}`,
      serverDate: serverDate,
      serverDay: serverDay,
      serverTime: serverTime
    });

  } catch (err) {
    return jsonResponse({
      status: 'error',
      message: 'حدث خطأ أثناء حفظ البيانات: ' + err.message
    });
  } finally {
    lock.releaseLock();
  }
}
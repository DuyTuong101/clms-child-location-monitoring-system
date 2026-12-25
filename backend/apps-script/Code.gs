function doPost(e) {
  const properties = PropertiesService.getScriptProperties();
  const expectedKey = properties.getProperty('ARDUINO_WEBHOOK_KEY');
  const receivedKey = e && e.parameter ? e.parameter.key : '';
  if (!expectedKey || receivedKey !== expectedKey) {
    return jsonOutput({
      status: 'error',
      spreadsheet: 'not_written',
      application: 'not_forwarded',
      error: 'invalid_webhook_key',
    });
  }

  if (!e || !e.postData || typeof e.postData.contents !== 'string') {
    return jsonOutput({
      status: 'error',
      spreadsheet: 'not_written',
      application: 'not_forwarded',
      error: 'missing_request_body',
    });
  }

  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch {
    return jsonOutput({
      status: 'error',
      spreadsheet: 'not_written',
      application: 'not_forwarded',
      error: 'invalid_json',
    });
  }

  if (!data || !Array.isArray(data.values) || data.values.length > 1000) {
    return jsonOutput({
      status: 'error',
      spreadsheet: 'not_written',
      application: 'not_forwarded',
      error: 'invalid_values',
    });
  }

  let spreadsheet = 'written';
  try {
    writeReadings(data);
  } catch {
    spreadsheet = 'failed';
    console.error('Spreadsheet write failed');
  }

  let application = 'failed';
  let applicationHttpStatus;
  const receiverUrl = properties.getProperty('CLMS_RECEIVER_URL');
  if (!receiverUrl || !/^https:\/\//i.test(receiverUrl)) {
    application = 'not_configured';
  } else {
    try {
      const response = UrlFetchApp.fetch(receiverUrl, {
        method: 'post',
        contentType: 'application/json',
        payload: e.postData.contents,
        followRedirects: true,
        muteHttpExceptions: true,
      });
      applicationHttpStatus = response.getResponseCode();
      application =
        applicationHttpStatus >= 200 && applicationHttpStatus < 300
          ? 'forwarded'
          : 'rejected';
    } catch {
      console.error('Application forwarding failed');
    }
  }

  const successful =
    spreadsheet === 'written' && application === 'forwarded';
  return jsonOutput({
    status: successful ? 'success' : 'partial_failure',
    spreadsheet,
    application,
    ...(applicationHttpStatus === undefined ? {} : { applicationHttpStatus }),
  });
}

function writeReadings(data) {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty(
    'CLMS_SPREADSHEET_ID',
  );
  const sheet = SpreadsheetApp.openById(spreadsheetId).getSheetByName('Gps');
  const timestamp = new Date();
  const rows = data.values.map(function (item) {
    if (!item || typeof item.name !== 'string') {
      throw new Error('Invalid variable entry');
    }
    const value =
      item.value !== null && typeof item.value === 'object'
        ? JSON.stringify(item.value)
        : item.value;
    return [
      timestamp,
      item.name,
      data.thing_id || '',
      value === undefined ? '' : value,
    ];
  });
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (rows.length > 0) {
      sheet
        .getRange(sheet.getLastRow() + 1, 1, rows.length, 4)
        .setValues(rows);
      SpreadsheetApp.flush();
    }
  } finally {
    lock.releaseLock();
  }
}

function jsonOutput(body) {
  console.log(JSON.stringify(body));
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

// Visualtory V2.0 Alpha - private, independent Apps Script installation.
const BUILD_VERSION = '2.0.0-alpha.1';
const REPORT_FORMAT_VERSION = '2.0.0-alpha.1';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const CONFIG_KEYS = ['VT_PROJECT_FOLDER','VT_PHOTO_FOLDER','VT_SHEET_ID','VT_REPORT_FOLDER','VT_DRAFT_FOLDER'];

// Pin the account in Script Properties before deploying. Never auto-claim ownership.
function requireOwner_() {
  const p = PropertiesService.getScriptProperties();
  const owner = (p.getProperty('VISUALTORY_OWNER_EMAIL') || '').trim().toLowerCase();
  const active = (Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  const effective = (Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
  if (!owner || !active || active !== owner || effective !== owner) {
    throw new Error('Access denied. Set VISUALTORY_OWNER_EMAIL to your own Google email in Script Properties; use a private owner-only deployment.');
  }
  return p;
}
function requireReady_() {
  const p = requireOwner_();
  if (p.getProperty('VT_READY') !== '1' || CONFIG_KEYS.some(k => !p.getProperty(k)) || !p.getProperty('GEMINI_API_KEY')) {
    throw new Error('Initialize your Visualtory workspace first.');
  }
  return p;
}
function resourceId_(key) {
  const id = requireReady_().getProperty(key);
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id || '')) throw new Error('Invalid workspace configuration: ' + key);
  return id;
}
function doGet() {
  requireOwner_();
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Visualtory').addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=5');
}
function getWorkspaceStatus() {
  const p = requireOwner_();
  const ready = p.getProperty('VT_READY') === '1' && CONFIG_KEYS.every(k => !!p.getProperty(k)) && !!p.getProperty('GEMINI_API_KEY');
  return { version: BUILD_VERSION, configured: ready, company: p.getProperty('VT_COMPANY') || '',
    timezone: p.getProperty('VT_TIMEZONE') || '', model: p.getProperty('GEMINI_MODEL') || DEFAULT_MODEL,
    reportsUrl: ready ? DriveApp.getFolderById(resourceId_('VT_REPORT_FOLDER')).getUrl() : '' };
}
function validateSetup_(input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid setup input.');
  const company = String(input.company || '').trim();
  const timezone = String(input.timezone || '').trim();
  const model = String(input.model || '').trim().replace(/^models\//, '');
  const key = String(input.key || '').trim();
  if (!company || company.length > 100) throw new Error('Enter a company or workspace name (1–100 characters).');
  if (!/^[A-Za-z0-9_+/-]{1,100}$/.test(timezone)) throw new Error('Enter a valid IANA timezone.');
  try { new Intl.DateTimeFormat('en-US', {timeZone: timezone}).format(new Date()); } catch (_) { throw new Error('Unknown timezone. Example: Asia/Makassar.'); }
  if (!/^gemini-[A-Za-z0-9._-]{1,100}$/.test(model)) throw new Error('Enter a valid Gemini model ID.');
  if (!/^[A-Za-z0-9_-]{20,300}$/.test(key)) throw new Error('Enter your Gemini API key.');
  return { company, timezone, model, key };
}
// Checkpoint each created resource. A retry reuses recorded IDs; never silently creates replacements for missing IDs.
function installResource_(p, key, getExisting, create) {
  const id = p.getProperty(key);
  if (id) return getExisting(id);
  const obj = create();
  p.setProperty(key, obj.getId());
  return obj;
}
function initializeWorkspace(input) {
  const p = requireOwner_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (p.getProperty('VT_READY') === '1') return getWorkspaceStatus();
    const c = validateSetup_(input);
    // Validate key/model and structured output before touching Drive. Never log the key.
    const response = requestGemini_({contents:[{parts:[{text:'Return exactly two items: chair and table.'}]}],generationConfig:{responseMimeType:'application/json',responseSchema:{type:'OBJECT',properties:{items:{type:'ARRAY',items:{type:'STRING'},minItems:2,maxItems:2}},required:['items']}}}, c);
    let probe;
    try { probe = JSON.parse(extractGeminiText_(response)); } catch (_) { throw new Error('Gemini structured output test failed. Check your model.'); }
    if (!probe || !Array.isArray(probe.items) || probe.items.length !== 2 || probe.items.some(v => typeof v !== 'string')) throw new Error('Gemini structured output test failed.');
    const root = installResource_(p,'VT_PROJECT_FOLDER',id=>DriveApp.getFolderById(id),()=>DriveApp.createFolder('Visualtory'));
    const child = (k,n)=>installResource_(p,k,id=>DriveApp.getFolderById(id),()=>root.createFolder(n));
    child('VT_PHOTO_FOLDER','Photos'); child('VT_REPORT_FOLDER','Reports'); child('VT_DRAFT_FOLDER','Visualtory Sessions');
    const ss = installResource_(p,'VT_SHEET_ID',id=>SpreadsheetApp.openById(id),()=>SpreadsheetApp.create('Visualtory Inventory Database'));
    DriveApp.getFileById(ss.getId()).moveTo(root);
    ss.setSpreadsheetTimeZone(c.timezone);
    const first = ss.getSheets()[0];
    if (ss.getSheets().length === 1 && first.getLastRow() === 0) {
      first.setName('START HERE'); first.getRange('A1:A3').setValues([['Visualtory Inventory'],['Your inventory room tabs appear here after finalization.'],['Photos and PDF reports are stored in your private Visualtory Drive folder.']]);
      first.setColumnWidth(1, 580); first.getRange('A1').setFontWeight('bold');
    }
    SpreadsheetApp.flush();
    p.setProperties({VT_COMPANY:c.company,VT_TIMEZONE:c.timezone,GEMINI_API_KEY:c.key,GEMINI_MODEL:c.model,VT_READY:'1'});
    return getWorkspaceStatus();
  } finally { lock.releaseLock(); }
}

function getGeminiConfig_() {
  const p = requireReady_();
  const key = (p.getProperty('GEMINI_API_KEY') || '').trim();
  const model = (p.getProperty('GEMINI_MODEL') || DEFAULT_MODEL).trim().replace(/^models\//, '');
  if (!key) throw new Error('GEMINI_API_KEY belum diatur di Script Properties.');
  if (!/^[a-zA-Z0-9._-]+$/.test(model)) throw new Error('Invalid Gemini model name.');
  return { key, model };
}

function setupCheck() {
  requireReady_();
  const p = PropertiesService.getScriptProperties();
  const out = {
    version: BUILD_VERSION,
    spreadsheet: SpreadsheetApp.openById(resourceId_('VT_SHEET_ID')).getName(),
    photoFolder: DriveApp.getFolderById(resourceId_('VT_PHOTO_FOLDER')).getName(),
    projectFolder: DriveApp.getFolderById(resourceId_('VT_PROJECT_FOLDER')).getName(),
    apiKeyConfigured: !!(p.getProperty('GEMINI_API_KEY') || '').trim(),
    model: p.getProperty('GEMINI_MODEL') || DEFAULT_MODEL
  };
  Logger.log(JSON.stringify(out, null, 2));
  return out;
}

function diagnoseVisualtoryPipeline() {
  requireReady_();
  const report = { version: BUILD_VERSION, timestamp: new Date().toISOString(), checks: {} };
  try {
    report.checks.setup = setupCheck();
  } catch (e) {
    report.checks.setupError = e.message;
  }
  try {
    report.checks.gemini = testGeminiConnection();
    if (report.checks.gemini.success) {
      const schemaProbe = requestGemini_({contents:[{parts:[{text:'Return two entries in items: chair and table.'}]}],generationConfig:{responseMimeType:'application/json',responseSchema:{type:'OBJECT',properties:{items:{type:'ARRAY',items:{type:'STRING'},minItems:2,maxItems:2}},required:['items']}}});
      const p = JSON.parse(extractGeminiText_(schemaProbe));
      report.checks.structuredOutput = {ok:Array.isArray(p.items) && p.items.length===2,count:Array.isArray(p.items)?p.items.length:0};
    }
  } catch (e) {
    report.checks.geminiError = e.message;
  }
  try {
    report.checks.pdf = testReportAccess();
  } catch (e) {
    report.checks.pdfError = e.message;
  }
  Logger.log('=== VISUALTORY DIAGNOSTIC REPORT ===\n' + JSON.stringify(report, null, 2));
  return report;
}

function requestGemini_(payload, setupConfig) {
  const { key, model } = setupConfig || getGeminiConfig_();
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  let res;
  try {
    res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': key },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
  } catch (e) {
    throw new Error(String(e.message || e).split(key).join('[REDACTED]'));
  }
  const status = res.getResponseCode();
  Logger.log('GEMINI MODEL: ' + model + ' | HTTP STATUS: ' + status);
  let body;
  try {
    body = JSON.parse(res.getContentText());
  } catch (e) {
    throw new Error('Invalid Gemini response. HTTP ' + status);
  }
  if (status !== 200) {
    const message = String((body.error && body.error.message) || 'Unknown Gemini API error').split(key).join('[REDACTED]');
    Logger.log('GEMINI ERROR: HTTP ' + status);
    throw new Error('Gemini HTTP ' + status + ': ' + message);
  }
  return body;
}

function extractGeminiText_(body) {
  const c = body.candidates && body.candidates[0];
  const parts = c && c.content && c.content.parts;
  if (!parts) {
    throw new Error('No AI response: ' + ((body.promptFeedback && body.promptFeedback.blockReason) || (c && c.finishReason) || 'Unknown'));
  }
  const text = parts.filter(x => x.text && !x.thought).map(x => x.text).join('').trim();
  if (!text) throw new Error('Gemini returned empty text.');
  return text;
}

function testGeminiConnection() {
  requireReady_();
  try {
    const { key, model } = getGeminiConfig_();
    const text = extractGeminiText_(requestGemini_({
      contents: [{ parts: [{ text: 'Reply with OK' }] }]
    })).split(key).join('[REDACTED]');
    return { success: true, model, response: text };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

function decodePhoto_(data) {
  if (typeof data !== 'string' || data.length > 2500000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data)) {
    throw new Error('Invalid JPEG or photo too large.');
  }
  return Utilities.base64Decode(data.split(',')[1]);
}

function validateBox_(box) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(v => typeof v === 'number' && Number.isFinite(v))) {
    return [0, 0, 1000, 1000];
  }
  const b = box.map(v => Math.max(0, Math.min(1000, Math.round(v))));
  return b[2] > b[0] && b[3] > b[1] ? b : [0, 0, 1000, 1000];
}

const INVENTORY_CATEGORIES = ['Furniture', 'Electronics', 'Decor', 'Linen', 'Kitchenware', 'Other', 'Uncategorized'];

function normalizeCategory_(value) {
  const key = String(value || '').trim().toLowerCase();
  return INVENTORY_CATEGORIES.find(c => c.toLowerCase() === key) || 'Uncategorized';
}

function roomSummary_(entries) {
  const rows = INVENTORY_CATEGORIES.map(category => ({
    category,
    entries: 0,
    units: { unit: 0, pcs: 0, pair: 0, set: 0 },
    unknown: 0
  }));
  for (const item of entries) {
    const r = rows.find(x => x.category === normalizeCategory_(item.category));
    r.entries++;
    const m = String(item.quantity).trim().match(/^(\d+)\s+(unit|pcs|pair|set)$/i);
    if (m && Number(m[1]) > 0) r.units[m[2].toLowerCase()] += Number(m[1]);
    else r.unknown++;
  }
  return rows.filter(x => x.entries);
}

function quantitySummary_(row) {
  const parts = Object.keys(row.units).filter(u => row.units[u]).map(u => row.units[u] + ' ' + u);
  if (row.unknown) parts.push(row.unknown + ' unconfirmed');
  return parts.join(' / ') || '-';
}

function normalizeInventoryItem_(item) {
  if (!item || typeof item !== 'object') return null;
  const quantity = Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 10000 ? item.quantity : 0;
  const out = {
    description: typeof item.description === 'string' ? item.description.slice(0, 500).trim() : '',
    category: normalizeCategory_(item.category),
    quantity: quantity,
    unit: ['unit', 'pcs', 'pair', 'set'].includes(item.unit) ? item.unit : 'unit',
    review: item.review !== false || !quantity || normalizeCategory_(item.category) === 'Uncategorized',
    reason: String(item.reason || '').slice(0, 300),
    box: validateBox_(item.box)
  };
  if (!out.description) return null;
  return out;
}

function visualtoryBuildInfo() {
  requireReady_();
  return getWorkspaceStatus();
}

function analyzeSceneV165(data) {
  requireReady_();
  decodePhoto_(data);
  const prompt = [
    'Perform an exhaustive ROOM INVENTORY audit of this photograph.',
    'Scan systematically from foreground to background and left to right.',
    'Identify EVERY distinct movable object or group of identical objects visible in the frame.',
    'CRITICAL: Do NOT collapse a room or multi-object scene into a single summary entry.',
    'For example, if a photo shows a sofa, a coffee table, two throw pillows, a floor lamp, and a framed painting, you MUST return 5 separate entries in the items array.',
    'Group ONLY identical objects of the same type (e.g., 2 matching wooden chairs -> quantity: 2, unit: "pcs"). Never group different object types together.',
    'Exclude fixed architectural surfaces (walls, floors, ceilings, built-in windows/doors).',
    'Include partially visible identifiable objects with review=true. Return an empty items array if no inventory objects are visible. Never fabricate objects. If more than 12 groups exist, prefer smaller scene photographs and flag review on returned entries.',
    'Write concise English descriptions. Do not invent unseen items or brands.',
    'Allowed categories: Furniture, Electronics, Decor, Linen, Kitchenware, Other.',
    'Allowed units: unit, pcs, pair, set.',
    'Provide a tight normalized bounding box [ymin, xmin, ymax, xmax] (0 to 1000) for each entry.'
  ].join(' ');

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      items: {
        type: 'ARRAY',
        description: 'List of every distinct inventory item or identical item group visible in the photograph (0 to 12 entries).',
        maxItems: 12,
        items: {
          type: 'OBJECT',
          properties: {
            description: { type: 'STRING', description: 'Concise English item description.' },
            category: { type: 'STRING', enum: ['Furniture', 'Electronics', 'Decor', 'Linen', 'Kitchenware', 'Other'] },
            quantity: { type: 'INTEGER', description: 'Visible count of identical objects in this group (0 if uncertain).' },
            unit: { type: 'STRING', enum: ['unit', 'pcs', 'pair', 'set'] },
            review: { type: 'BOOLEAN', description: 'True if partially occluded or quantity/type needs human verification.' },
            reason: { type: 'STRING', description: 'Brief note if review is true, otherwise empty string.' },
            box: {
              type: 'ARRAY',
              items: { type: 'INTEGER' },
              minItems: 4, maxItems: 4,
              description: 'Normalized bounding box [ymin, xmin, ymax, xmax] from 0 to 1000.'
            }
          },
          required: ['description', 'category', 'quantity', 'unit', 'review', 'reason', 'box']
        }
      }
    },
    required: ['items']
  };

  const response = requestGemini_({
    contents: [{
      parts: [
        { text: prompt },
        { inline_data: { mime_type: 'image/jpeg', data: data.split(',')[1] } }
      ]
    }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: responseSchema,
      temperature: 0.2
    }
  });

  const raw = extractGeminiText_(response).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error('Gemini returned invalid scene JSON. Retry AI.');
  }

  const list = Array.isArray(parsed) ? parsed : (parsed && parsed.items);
  if (!Array.isArray(list)) {
    throw new Error('Gemini returned an unexpected format instead of an inventory list. Retry AI.');
  }
  if (list.length > 12) {
    throw new Error('More than 12 groups detected. Photograph smaller sections to avoid losing entries.');
  }
  const items = list.map(normalizeInventoryItem_).filter(Boolean);
  if (items.length !== list.length) throw new Error('Incomplete item response; retry AI.');
  if (!items.length) {
    throw new Error('No valid inventory items returned. Retry AI or enter details manually.');
  }
  Logger.log('Scene detection (' + BUILD_VERSION + '): ' + items.length + ' groups');
  return { version: BUILD_VERSION, items: items };
}


function clean_(s, n) {
  return String(s || '').trim().slice(0, n);
}

function safeText_(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function dateSerial_(value) {
  const s = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Select a valid inventory date.');
  const d = new Date(s + 'T00:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== s || s < '1900-01-01' || s > '2100-12-31') {
    throw new Error('Select a valid inventory date.');
  }
  return Math.round((d.getTime() - Date.UTC(1899, 11, 30)) / 86400000);
}

function createInventorySheet_(ss, title) {
  const sheet = ss.insertSheet(title);
  sheet.getRange('A1:H1')
    .setValues([['No', 'Description', 'Quantity', 'Photo', 'Entry ID', 'Drive File ID', 'Date', 'Category']])
    .setBackground('#e8eaed')
    .setFontWeight('bold')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle');
  sheet.setFrozenRows(1);
  sheet.setRowHeight(1, 32);
  [60, 380, 120, 170].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
  sheet.hideColumns(5, 2);
  sheet.setColumnWidth(7, 130);
  sheet.setColumnWidth(8, 140);
  return sheet;
}

function ensureDateColumn_(sheet) {
  if (sheet.getMaxColumns() < 7) sheet.insertColumnsAfter(sheet.getMaxColumns(), 7 - sheet.getMaxColumns());
  const h = sheet.getRange('G1');
  const v = h.getValue();
  if (v === 'Date') return;
  if (v !== '' || sheet.getRange(1, 7, Math.max(1, sheet.getLastRow()), 1).getValues().some(row => row[0] !== '')) {
    throw new Error('Column G already contains data; date migration stopped.');
  }
  h.setValue('Date').setBackground('#e8eaed').setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('middle');
  sheet.setColumnWidth(7, 130);
  sheet.showColumns(7);
}

function categoryColumn_(sheet, create) {
  const last = sheet.getLastColumn();
  if (last >= 8) {
    const headers = sheet.getRange(1, 8, 1, last - 7).getValues()[0];
    const i = headers.indexOf('Category');
    if (i >= 0) return i + 8;
  }
  if (!create) return 0;
  const col = Math.max(8, last + 1);
  if (col > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), col - sheet.getMaxColumns());
  sheet.getRange(1, col).setValue('Category').setBackground('#e8eaed').setFontWeight('bold').setHorizontalAlignment('center');
  sheet.setColumnWidth(col, 140);
  return col;
}

function saveItemPrivate_(property, room, item) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return saveItemUnlocked_(property, room, item);
  } finally {
    lock.releaseLock();
  }
}

function saveItemUnlocked_(property, room, item) {
  property = clean_(property, 100);
  room = clean_(room, 100);
  if (!property || !room) throw new Error('Property and room are required.');
  if (!item || typeof item !== 'object') throw new Error('Invalid inventory item.');
  const desc = clean_(item.description, 500);
  const qty = Number(item.quantity);
  const unit = clean_(item.unit, 12);
  const id = clean_(item.id, 80);
  if (!desc || !Number.isInteger(qty) || qty < 1 || qty > 10000 || !['unit', 'pcs', 'pair', 'set'].includes(unit) || !/^[a-zA-Z0-9-]{12,80}$/.test(id)) {
    throw new Error('Review description, quantity and unit.');
  }
  const date = dateSerial_(item.date);
  const bytes = decodePhoto_(item.photo);
  let file, row, sheet, categoryCol;
  try {
    const ss = SpreadsheetApp.openById(resourceId_('VT_SHEET_ID'));
    const title = inventorySheetTitle_(property, room);
    sheet = ss.getSheetByName(title) || createInventorySheet_(ss, title);
    ensureDateColumn_(sheet);
    categoryCol = categoryColumn_(sheet, true);
    const last = sheet.getLastRow();
    if (last > 1 && sheet.getRange(2, 5, last - 1, 1).createTextFinder(id).matchEntireCell(true).findNext()) {
      return { duplicate: true, url: ss.getUrl() + '#gid=' + sheet.getSheetId() };
    }
    row = last + 1;
    if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
    file = DriveApp.getFolderById(resourceId_('VT_PHOTO_FOLDER')).createFile(Utilities.newBlob(bytes, 'image/jpeg', id + '.jpg'));
    sheet.getRange(row, 1, 1, 7).setValues([[row - 1, safeText_(desc), qty + ' ' + unit, '', id, file.getId(), date]]).setVerticalAlignment('middle');
    sheet.getRange(row, categoryCol).setValue(normalizeCategory_(item.category));
    sheet.getRange(row, 1).setHorizontalAlignment('center');
    sheet.getRange(row, 2).setWrap(true);
    sheet.getRange(row, 3).setHorizontalAlignment('center');
    sheet.getRange(row, 7).setNumberFormat('dd MMM yyyy').setHorizontalAlignment('center');
    sheet.setRowHeight(row, 110);
    sheet.insertImage(file.getBlob(), 4, row)
      .setWidth(Math.max(1, Math.min(160, Math.round(Number(item.width) || 160))))
      .setHeight(Math.max(1, Math.min(100, Math.round(Number(item.height) || 100))))
      .setAnchorCellXOffset(4)
      .setAnchorCellYOffset(4);
    SpreadsheetApp.flush();
    Logger.log('INVENTORY SAVED: ' + id);
    return { duplicate: false, url: ss.getUrl() + '#gid=' + sheet.getSheetId() };
  } catch (e) {
    Logger.log('SAVE ERROR: ' + e.message);
    if (file) {
      try {
        if (sheet && row) {
          sheet.getImages().filter(i => i.getAnchorCell().getRow() === row && i.getAnchorCell().getColumn() === 4).forEach(i => i.remove());
          sheet.getRange(row, 1, 1, 7).clearContent();
          if (categoryCol) sheet.getRange(row, categoryCol).clearContent();
        }
        file.setTrashed(true);
      } catch (re) {
        Logger.log('ROLLBACK ERROR: ' + re.message);
      }
    }
    throw new Error(e.message);
  }
}

function inventorySheetTitle_(property, room) {
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify([property, room]))
    .slice(0, 5)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2))
    .join('');
  return (property + ' - ' + room).replace(/[\[\]:*?\/\\]/g, '-').replace(/[\x00-\x1f]/g, ' ').slice(0, 85) + ' ' + hash;
}

function reportsFolder_() {
  return DriveApp.getFolderById(resourceId_('VT_REPORT_FOLDER'));
}

function normalizeSheetDate_(val, spreadsheetTz) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, spreadsheetTz, 'yyyy-MM-dd');
  }
  if (typeof val === 'number') {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(val) * 86400000).toISOString().slice(0, 10);
  }
  return String(val || '').trim();
}

function createReport_(property, room, date, entryIds) {
  let docId, stage = 'validate inputs';
  try {
    property = clean_(property, 100);
    room = clean_(room, 100);
    date = String(date || '');
    if (!property || !room) throw new Error('Enter property and room.');
    dateSerial_(date);
    if (!Array.isArray(entryIds) || !entryIds.length || entryIds.length > 50 || entryIds.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9-]{12,80}$/.test(id))) {
      throw new Error('Invalid report selection.');
    }
    if (new Set(entryIds).size !== entryIds.length) throw new Error('Duplicate report selection.');

    stage = 'open spreadsheet';
    const ss = SpreadsheetApp.openById(resourceId_('VT_SHEET_ID'));
    const sheet = ss.getSheetByName(inventorySheetTitle_(property, room));
    if (!sheet || sheet.getLastRow() < 2) throw new Error('Save inventory before creating a report.');
    if (sheet.getRange('G1').getValue() !== 'Date') throw new Error('No dated inventory found.');

    stage = 'read sheet rows';
    const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues();
    const categoryCol = categoryColumn_(sheet, false);
    const categories = categoryCol ? sheet.getRange(2, categoryCol, rows.length, 1).getValues() : [];
    const byId = new Map(rows.map((row, i) => [String(row[4]), { row, category: normalizeCategory_(categories[i] && categories[i][0]) }]));

    stage = 'match entries & dates';
    const ssTz = ss.getSpreadsheetTimeZone();
    const selected = entryIds.map(id => {
      const record = byId.get(id);
      if (!record || !record.row[5]) throw new Error('A selected item has not been saved to Sheet.');
      const row = record.row;
      const rowDate = normalizeSheetDate_(row[6], ssTz);
      if (rowDate !== date) {
        throw new Error('Date mismatch for item (' + rowDate + ' vs ' + date + ').');
      }
      return {
        description: String(row[1]),
        quantity: String(row[2]),
        fileId: String(row[5]),
        category: record.category
      };
    });

    stage = 'access Reports folder';
    const folder = reportsFolder_();
    const name = ('Visualtory - ' + property + ' - ' + room + ' - ' + date).replace(/[\x00-\x1f\/\\]/g, '-').slice(0, 160);

    stage = 'create Google Doc';
    const doc = DocumentApp.create(name);
    docId = doc.getId();

    stage = 'format document';
    const body = doc.getBody();
    body.setPageWidth(595.28).setPageHeight(841.89).setMarginTop(36).setMarginBottom(36).setMarginLeft(36).setMarginRight(36);
    body.appendParagraph('VISUALTORY').setHeading(DocumentApp.ParagraphHeading.TITLE).editAsText().setForegroundColor('#075d9d');
    body.appendParagraph('PROPERTY INVENTORY REPORT').setHeading(DocumentApp.ParagraphHeading.SUBTITLE);
    body.appendParagraph(requireReady_().getProperty('VT_COMPANY') || 'Visualtory').editAsText().setFontSize(11);
    body.appendParagraph('Property: ' + property + '  |  Room / Area: ' + room).editAsText().setFontSize(11);
    body.appendParagraph('Inventory date: ' + date + '  |  Entries: ' + selected.length).editAsText().setFontSize(10);

    body.appendParagraph('ROOM SUMMARY - CURRENT INSPECTION').setHeading(DocumentApp.ParagraphHeading.HEADING2);
    const summary = roomSummary_(selected);
    const summaryTable = body.appendTable([
      ['Category', 'Entries', 'Quantity by unit'],
      ...summary.map(r => [r.category, String(r.entries), quantitySummary_(r)])
    ]);
    [150, 75, 280].forEach((w, i) => summaryTable.setColumnWidth(i, w));
    summaryTable.setBorderColor('#dce7ef').setBorderWidth(0.75);
    for (let i = 0; i < 3; i++) {
      const cell = summaryTable.getRow(0).getCell(i);
      cell.setBackgroundColor('#075d9d');
      cell.editAsText().setBold(true).setForegroundColor('#ffffff').setFontSize(10);
    }
    body.appendParagraph('Total inventory entries: ' + selected.length + ' | Quantities shown separately by unit.').editAsText().setFontSize(10);

    body.appendParagraph('ITEM DETAILS').setHeading(DocumentApp.ParagraphHeading.HEADING2);
    stage = 'build item table';
    const table = body.appendTable([
      ['No', 'Category', 'Description', 'Quantity', 'Photo'],
      ...selected.map((item, i) => [String(i + 1), item.category, item.description, item.quantity, ''])
    ]);
    [30, 90, 190, 70, 125].forEach((w, i) => table.setColumnWidth(i, w));
    table.setBorderColor('#dce7ef').setBorderWidth(0.75);
    const header = table.getRow(0);
    for (let i = 0; i < 5; i++) {
      const cell = header.getCell(i);
      cell.setBackgroundColor('#075d9d');
      cell.editAsText().setBold(true).setForegroundColor('#ffffff').setFontSize(10);
    }

    selected.forEach((item, i) => {
      stage = 'insert photo for entry ' + (i + 1);
      const tr = table.getRow(i + 1);
      for (let j = 0; j < 4; j++) {
        tr.getCell(j).editAsText().setFontSize(10);
      }
      const cell = tr.getCell(4);
      const blob = DriveApp.getFileById(item.fileId).getBlob();
      const image = cell.getChild(0).asParagraph().appendInlineImage(blob);
      const w = image.getWidth(), h = image.getHeight(), scale = Math.min(1, 108 / w, 100 / h);
      image.setWidth(Math.max(1, Math.round(w * scale))).setHeight(Math.max(1, Math.round(h * scale)));
    });

    stage = 'save Google Doc';
    doc.saveAndClose();
    stage = 'convert to PDF';
    const pdf = DriveApp.getFileById(docId).getAs(MimeType.PDF).setName(name + '.pdf');
    stage = 'save PDF to Drive';
    const file = folder.createFile(pdf);
    return { url: file.getUrl(), name: file.getName(), fileId: file.getId(), count: selected.length, version: REPORT_FORMAT_VERSION };
  } catch (e) {
    Logger.log('REPORT ERROR [' + stage + ']: ' + e.message);
    throw new Error('PDF [' + stage + ']: ' + String(e.message || e));
  } finally {
    if (docId) {
      try {
        DriveApp.getFileById(docId).setTrashed(true);
      } catch (e) {
        Logger.log('Temporary report cleanup failed: ' + e.message);
      }
    }
  }
}

// ---------- Private cloud drafts ----------

function withDraftLock_(fn) {
  const l = LockService.getScriptLock();
  l.waitLock(30000);
  try {
    return fn();
  } finally {
    l.releaseLock();
  }
}

function validDraftId_(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) {
    throw new Error('Invalid session or item ID.');
  }
  return id;
}

function draftRoot_() {
  return DriveApp.getFolderById(resourceId_('VT_DRAFT_FOLDER'));
}

function draftFolder_(id, create) {
  const root = draftRoot_();
  const f = root.getFoldersByName(validDraftId_(id));
  if (f.hasNext()) return f.next();
  if (!create) throw new Error('Session not found.');
  return root.createFolder(id);
}

function namedFile_(folder, name) {
  const files = folder.getFilesByName(name);
  return files.hasNext() ? files.next() : null;
}

function readDraft_(folder) {
  const f = namedFile_(folder, 'session.json');
  return f ? JSON.parse(f.getBlob().getDataAsString()) : null;
}

function putDraft_(folder, m) {
  m.updatedAt = new Date().toISOString();
  m.rev++;
  const json = JSON.stringify(m);
  const f = namedFile_(folder, 'session.json');
  if (f) f.setContent(json);
  else folder.createFile('session.json', json, MimeType.PLAIN_TEXT);
  return m;
}

function summaryDraft_(m) {
  return {
    id: m.id,
    property: m.property,
    room: m.room,
    date: m.date,
    updatedAt: m.updatedAt,
    count: m.items.length,
    saved: m.items.filter(i => i.saved).length,
    rev: m.rev,
    locked: !!m.locked,
    report: m.report || null,
    sheetUrl: m.sheetUrl || ''
  };
}

function checkRevision_(m, rev) {
  if (!m || m.rev !== rev) {
    throw new Error('SESSION_CONFLICT: session changed elsewhere. Reopen the session before editing.');
  }
}

function assetName_(id, kind) {
  return validDraftId_(id) + '-' + kind + '.jpg';
}

function storeAsset_(folder, id, kind, data) {
  const name = assetName_(id, kind);
  const existing = namedFile_(folder, name);
  if (existing) return existing.getName();
  const bytes = decodePhoto_(data);
  folder.createFile(Utilities.newBlob(bytes, 'image/jpeg', name));
  return name;
}

function assetData_(folder, name) {
  if (!/^[a-f0-9-]{36}-(original|crop-[a-f0-9-]{36})\.jpg$/i.test(name)) {
    throw new Error('Invalid draft photo reference.');
  }
  const f = namedFile_(folder, name);
  if (!f) throw new Error('Draft photo missing: ' + name);
  return 'data:image/jpeg;base64,' + Utilities.base64Encode(f.getBlob().getBytes());
}

function reconcileDraft_(m) {
  if (!m.locked || !m.property || !m.room) return false;
  const ss = SpreadsheetApp.openById(resourceId_('VT_SHEET_ID'));
  const sh = ss.getSheetByName(inventorySheetTitle_(m.property, m.room));
  if (!sh || sh.getLastRow() < 2) return false;
  const ids = new Set(sh.getRange(2, 5, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0])));
  let changed = false;
  m.items.forEach(i => {
    if (!i.saved && ids.has(i.id)) {
      i.saved = true;
      changed = true;
    }
  });
  if (changed) {
    m.sheetUrl = ss.getUrl() + '#gid=' + sh.getSheetId();
    m.report = null;
  }
  return changed;
}

function listDraftSessions() {
  requireReady_();
  return withDraftLock_(() => {
    const folders = draftRoot_().getFolders(), out = [];
    while (folders.hasNext()) {
      const f = folders.next();
      if (!/^[a-f0-9-]{36}$/i.test(f.getName())) continue;
      try {
        const m = readDraft_(f);
        if (m) out.push(summaryDraft_(m));
      } catch (e) {
        Logger.log('Draft list skipped: ' + f.getName());
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });
}

function openDraftSession(id) {
  requireReady_();
  return withDraftLock_(() => {
    const folder = draftFolder_(id, false);
    const m = readDraft_(folder);
    if (!m) throw new Error('Session not found.');
    if (reconcileDraft_(m)) {
      putDraft_(folder, m);
    }
    return m;
  });
}

function getDraftPhotos_(id, itemId) {
  return withDraftLock_(() => {
    const f = draftFolder_(id, false);
    const m = readDraft_(f);
    const i = m && m.items.find(x => x.id === itemId);
    if (!i) throw new Error('Draft item not found.');
    const original = assetData_(f, i.originalRef);
    return { original, photo: i.cropRef ? assetData_(f, i.cropRef) : original };
  });
}

// Read-only, revision-checked photo batch. Only assets referenced by this session are returned.
function getDraftPhotoBatch(id, rev, itemIds, cachedRefs) {
  requireReady_();
  return withDraftLock_(() => {
    if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length > 3 || new Set(itemIds).size !== itemIds.length) {
      throw new Error('Invalid photo batch (1 to 3 entries).');
    }
    if (!Array.isArray(cachedRefs) || cachedRefs.length > 100 || cachedRefs.some(x => typeof x !== 'string')) {
      throw new Error('Invalid photo cache references.');
    }
    const f = draftFolder_(id, false);
    const m = readDraft_(f);
    checkRevision_(m, rev);
    const known = new Set(cachedRefs), assets = {};
    const entries = itemIds.map(itemId => {
      validDraftId_(itemId);
      const item = m.items.find(x => x.id === itemId);
      if (!item) throw new Error('Draft item not found: ' + itemId);
      const original = item.originalRef, photo = item.cropRef || original;
      for (const ref of [original, photo]) {
        if (!ref || !/^[a-f0-9-]{36}-(original|crop-[a-f0-9-]{36})\.jpg$/i.test(ref)) {
          throw new Error('Invalid draft photo reference.');
        }
        if (!known.has(ref) && !Object.prototype.hasOwnProperty.call(assets, ref)) assets[ref] = assetData_(f, ref);
      }
      return { id: itemId, originalRef: original, photoRef: photo };
    });
    return { rev: m.rev, entries, assets };
  });
}

function saveDraftSession(id, rev, input) {
  requireReady_();
  return withDraftLock_(() => {
    validDraftId_(id);
    if (!input || !Array.isArray(input.items) || input.items.length > 50) {
      throw new Error('Invalid draft (maximum 50 items).');
    }
    const folder = draftFolder_(id, rev === 0);
    const prior = readDraft_(folder);
    if (prior) checkRevision_(prior, rev);
    else if (rev !== 0) throw new Error('Session not found.');

    const m = prior || { id, rev: 0, createdAt: new Date().toISOString(), locked: false, items: [], report: null, sheetUrl: '' };
    const p = clean_(input.property, 100);
    const r = clean_(input.room, 100);
    const date = String(input.date || '');
    dateSerial_(date);
    if (m.locked && (p !== m.property || r !== m.room || date !== m.date)) {
      throw new Error('Inspection details are locked after first save. Start a new session.');
    }

    const old = new Map(m.items.map(i => [i.id, i]));
    const sharedRefs = new Map();
    m.items.forEach(i => { if (i.originalRef) sharedRefs.set(i.sourcePhotoId || i.id, i.originalRef); });

    const seen = new Set(), next = [];
    for (const v of input.items) {
      const itemId = validDraftId_(v.id);
      if (seen.has(itemId)) throw new Error('Duplicate draft item ID.');
      seen.add(itemId);

      const prev = old.get(itemId);
      if (prev && prev.saved) {
        next.push(prev);
        continue;
      }

      const sourcePhotoId = prev ? (prev.sourcePhotoId || prev.id) : (v.sourcePhotoId ? validDraftId_(v.sourcePhotoId) : itemId);
      let originalRef = prev ? prev.originalRef : sharedRefs.get(sourcePhotoId);
      if (!originalRef) {
        originalRef = storeAsset_(folder, sourcePhotoId, 'original', v.original);
        sharedRefs.set(sourcePhotoId, originalRef);
      }

      let cropRef = (prev && prev.cropRef) || null;
      if (v.cropVersion && (!prev || v.cropVersion !== prev.cropVersion)) {
        validDraftId_(v.cropVersion);
        cropRef = storeAsset_(folder, itemId, 'crop-' + v.cropVersion, v.photo);
      }

      const q = Number(v.quantity);
      const state = ['queued', 'processing', 'ready', 'failed'].includes(v.state) ? v.state : 'queued';
      next.push({
        id: itemId,
        sourcePhotoId: sourcePhotoId,
        originalRef: originalRef,
        cropRef: cropRef,
        cropVersion: v.cropVersion || null,
        description: clean_(v.description, 500),
        category: normalizeCategory_(v.category),
        quantity: Number.isInteger(q) && q >= 0 && q <= 10000 ? q : 0,
        unit: ['unit', 'pcs', 'pair', 'set'].includes(v.unit) ? v.unit : 'unit',
        state: state === 'processing' ? 'queued' : state,
        review: !!v.review,
        reason: clean_(v.reason, 500),
        width: Math.max(1, Math.min(160, Math.round(Number(v.width) || 160))),
        height: Math.max(1, Math.min(100, Math.round(Number(v.height) || 100))),
        saved: false
      });
    }

    if (m.items.some(i => i.saved && !seen.has(i.id))) {
      throw new Error('Saved items cannot be removed from a session.');
    }
    const before = JSON.stringify(m.items);
    if (before !== JSON.stringify(next) || p !== m.property || r !== m.room || date !== m.date) {
      m.report = null;
    }
    m.property = p;
    m.room = r;
    m.date = date;
    m.items = next;
    putDraft_(folder, m);
    return summaryDraft_(m);
  });
}

function commitDraftItem(id, rev, itemId) {
  requireReady_();
  return withDraftLock_(() => {
    const f = draftFolder_(id, false);
    const m = readDraft_(f);
    checkRevision_(m, rev);
    if (!m.property || !m.room) throw new Error('Enter property and room.');
    const i = m.items.find(x => x.id === itemId);
    if (!i) throw new Error('Draft item not found.');
    if (i.saved) return summaryDraft_(m);
    if (!m.locked) {
      m.locked = true;
      putDraft_(f, m);
    }
    const result = saveItemUnlocked_(m.property, m.room, {
      id: i.id,
      description: i.description,
      category: normalizeCategory_(i.category),
      quantity: i.quantity,
      unit: i.unit,
      date: m.date,
      photo: assetData_(f, i.cropRef || i.originalRef),
      width: i.width,
      height: i.height
    });
    i.saved = true;
    m.sheetUrl = result.url;
    m.report = null;
    putDraft_(f, m);
    return summaryDraft_(m);
  });
}

function createDraftReport(id, rev) {
  requireReady_();
  const snap = withDraftLock_(() => {
    const f = draftFolder_(id, false);
    const m = readDraft_(f);
    checkRevision_(m, rev);
    if (!m.items.length || m.items.some(i => !i.saved)) {
      throw new Error('Save all items before making a report.');
    }
    return m;
  });
  if (snap.report && snap.report.version === REPORT_FORMAT_VERSION) return summaryDraft_(snap);
  const report = createReport_(snap.property, snap.room, snap.date, snap.items.map(i => i.id));
  try {
    return withDraftLock_(() => {
      const f = draftFolder_(id, false);
      const m = readDraft_(f);
      checkRevision_(m, rev);
      if (m.items.some(i => !i.saved)) throw new Error('SESSION_CONFLICT: inventory changed during report generation.');
      m.report = report;
      putDraft_(f, m);
      return summaryDraft_(m);
    });
  } catch (e) {
    if (String(e.message || e).includes('SESSION_CONFLICT') && report.fileId) {
      try { DriveApp.getFileById(report.fileId).setTrashed(true); } catch (cleanup) { Logger.log('Unpublished report cleanup: '+cleanup.message); }
    }
    throw e;
  }
}

function testReportAccess() {
  requireReady_();
  let id;
  try {
    const doc = DocumentApp.create('Visualtory temporary PDF permission test');
    id = doc.getId();
    const body = doc.getBody();
    body.setPageWidth(595.28).setPageHeight(841.89).setMarginTop(36).setMarginBottom(36).setMarginLeft(36).setMarginRight(36);
    body.appendParagraph('Visualtory PDF test');
    const table = body.appendTable([['No','Category','Description','Quantity','Photo'],['1','Furniture','Test item','1 unit','']]);
    [30,90,190,70,125].forEach((w,i)=>table.setColumnWidth(i,w));
    table.setBorderColor('#dce7ef').setBorderWidth(0.75);
    const cell=table.getRow(0).getCell(0);cell.setBackgroundColor('#075d9d');cell.editAsText().setBold(true).setForegroundColor('#ffffff').setFontSize(10);
    const blob=Utilities.newBlob(Utilities.base64Decode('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'),'image/jpeg','diagnostic.jpg');
    table.getRow(1).getCell(4).getChild(0).asParagraph().appendInlineImage(blob).setWidth(80).setHeight(60);
    doc.saveAndClose();
    const pdf = DriveApp.getFileById(id).getAs(MimeType.PDF);
    const bytes = pdf.getBytes().length;
    if (!bytes) throw new Error('Empty PDF');
    const folder = reportsFolder_();
    const test = folder.createFile(pdf.setName('Visualtory temporary PDF permission test.pdf'));
    try {
      Logger.log('PDF TEST PASSED: ' + bytes + ' bytes');
      return { ok: true, bytes };
    } finally {
      test.setTrashed(true);
    }
  } catch (e) {
    Logger.log('PDF TEST FAILED: ' + e.message);
    throw e;
  } finally {
    if (id) DriveApp.getFileById(id).setTrashed(true);
  }
}

// Visualtory Inventory 2.0.0-alpha.3 - Hierarchical recognition - compatible flat entries
const BUILD_VERSION = '2.0.0-alpha.3';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const CONFIG_KEYS = ['VT_PROJECT_FOLDER','VT_PHOTO_FOLDER','VT_SHEET_ID','VT_REPORT_FOLDER','VT_DRAFT_FOLDER'];
const PIPELINE_SEGMENT_SIZE = 15;
const MAX_SESSION_ITEMS = 1000;
const REPORT_PART_SIZE = 30;
const COMMIT_BATCH_SIZE = 10;
const REPORT_FORMAT_VERSION = '1.7.0';
// Report policy marker: legacy source-v1 builds must not be mixed with item-only builds.
const MASTER_PHOTO_FORMAT = 'items-only-v1';

function doGet(e) {
  requireOwner_();
  const output=HtmlService.createHtmlOutputFromFile('Index');
  output.setContent(output.getContent().replace('VT_SCOPE_PLACEHOLDER',deviceScope_()));
  return output.setTitle('Visualtory').addMetaTag('viewport','width=device-width, initial-scale=1, maximum-scale=5');
}

function getGeminiConfig_() {
  const p = requireReady_();
  const key = (p.getProperty('GEMINI_API_KEY') || '').trim();
  const model = (p.getProperty('GEMINI_MODEL') || DEFAULT_MODEL).trim().replace(/^models\//, '');
  if (!key) throw new Error('GEMINI_API_KEY is not configured in Script Properties.');
  if (!/^[a-zA-Z0-9._-]+$/.test(model)) throw new Error('Invalid Gemini model name.');
  const candidate = (p.getProperty('GEMINI_FALLBACK_MODEL') || '').trim().replace(/^models\//, '');
  const verified = p.getProperty('VISUALTORY_VERIFIED_FALLBACK') || '';
  const fallback = candidate && candidate !== model && /^[a-zA-Z0-9._-]+$/.test(candidate) && verified === BUILD_VERSION + ':' + candidate ? candidate : '';
  return { key, model, fallback };
}

function setupCheck() {requireOwner_();
  const p = PropertiesService.getScriptProperties();
  const out = {
    version: BUILD_VERSION,
    spreadsheet: SpreadsheetApp.openById(inventorySheetId_()).getName(),
    photoFolder: DriveApp.getFolderById(photoFolderId_()).getName(),
    projectFolder: DriveApp.getFolderById(projectFolderId_()).getName(),
    documents: inventoryDocumentLinks_(),
    apiKeyConfigured: !!(p.getProperty('GEMINI_API_KEY') || '').trim(),
    model: p.getProperty('GEMINI_MODEL') || DEFAULT_MODEL,
    fallbackModel: p.getProperty('GEMINI_API_KEY') ? getGeminiConfig_().fallback || null : null
  };
  return out;
}

function diagnoseVisualtoryPipeline() {requireOwner_();
  const report = { version: BUILD_VERSION, timestamp: new Date().toISOString(), checks: {} };
  try {
    report.checks.setup = setupCheck();
  } catch (e) {
    report.checks.setupError = e.message;
  }
  try {
    report.checks.gemini = testGeminiConnection();
    if (report.checks.gemini.success) {
      report.checks.structuredOutput = probeInventorySchema_();
    }
  } catch (e) {
    report.checks.geminiError = e.message;
  }
  try {
    report.checks.pdf = testReportAccess();
    report.checks.backgroundWorker = {installed:bgWorkerInstalled_()};
  } catch (e) {
    report.checks.pdfError = e.message;
  }
  console.log('Visualtory diagnostics: %s', JSON.stringify({
    setup: !!report.checks.setup, gemini: !!report.checks.gemini?.success,
    structuredOutput: !!report.checks.structuredOutput?.ok, pdf: !!report.checks.pdf?.ok,
    worker: !!report.checks.backgroundWorker?.installed
  }));
  return report;
}

function requestGemini_(payload, forcedModel, config = getGeminiConfig_()) {
  const { key, model, fallback } = config;
  try { return requestGeminiModel_(payload, key, forcedModel || model); }
  catch (e) {
    if (!forcedModel && fallback && /^Gemini HTTP (500|502|503|504):/.test(e.message)) {
      Logger.log('Primary temporarily unavailable; trying verified fallback: ' + fallback);
      return requestGeminiModel_(payload, key, fallback);
    }
    throw e;
  }
}

function requestGeminiModel_(payload, key, model) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  let res, status;
  // Retry only temporary server overload. No automatic retries for quota/auth errors.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json',
        headers: { 'x-goog-api-key': key }, payload: JSON.stringify(payload),
        muteHttpExceptions: true
      });
    } catch (e) {
      throw new Error('Gemini connection failure. Try again.');
    }
    status = res.getResponseCode();
    Logger.log('GEMINI MODEL: ' + model + ' | HTTP STATUS: ' + status + ' | attempt ' + (attempt + 1));
    if (![500, 502, 503, 504].includes(status) || attempt === 2) break;
    Utilities.sleep(1500 * Math.pow(2, attempt) + Math.floor(Math.random() * 500));
  }
  let body;
  try {
    body = JSON.parse(res.getContentText());
  } catch (e) {
    if(status!==200)throw new Error('Gemini HTTP ' + status + ': Non-JSON response');
    throw new Error('Invalid Gemini response. HTTP ' + status);
  }
  if (status !== 200) {
    throw new Error('Gemini HTTP ' + status + ': request failed. Check model, key, and quota.');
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

function testGeminiConnection() {requireOwner_();
  try {
    const { key, model } = getGeminiConfig_();
    const text = extractGeminiText_(requestGemini_({
      contents: [{ parts: [{ text: 'Reply with OK' }] }]
    }, model)).split(key).join('[REDACTED]');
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

function repairSceneBox_(box) {
  if (!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite)) return box;
  const b=box.map(v=>Math.max(0,Math.min(1000,Math.round(v))));
  return [Math.min(b[0],b[2]),Math.min(b[1],b[3]),Math.max(b[0],b[2]),Math.max(b[1],b[3])];
}
function normalizeInventoryItem_(item) {
  if (!item || typeof item !== 'object') return null;
  item={...item,box:repairSceneBox_(item.box)};
  const quantity = Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 10000 ? item.quantity : 0;
  const out = {
    description: typeof item.description === 'string' ? item.description.slice(0, 500).trim() : '',
    category: hangerCategoryIssue_(item) ? 'Other' : normalizeCategory_(item.category),
    quantity: quantity,
    unit: ['unit', 'pcs', 'pair', 'set'].includes(item.unit) ? item.unit : 'unit',
    review: item.review !== false || !quantity || normalizeCategory_(item.category) === 'Uncategorized' || !['unit','pcs','pair','set'].includes(item.unit) || !sceneBoxValid_(item.box),
    reason: String(item.reason || '').slice(0, 300),
    box: validateBox_(item.box)
  };
  if (!out.description) return null;
  if (!sceneBoxValid_(item.box)) out.reason=('Invalid AI crop geometry; verify or adjust crop. '+out.reason).slice(0,300);
  if (!['unit','pcs','pair','set'].includes(item.unit)) out.reason=('Invalid AI unit; verify unit. '+out.reason).slice(0,300);
  return out;
}

function inventoryDocumentLinks_() {
  // Links only: Google Drive ACLs remain unchanged. Both resources cover all properties.
  return {
    spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/' + inventorySheetId_() + '/edit',
    photosUrl: 'https://drive.google.com/drive/folders/' + photoFolderId_()
  };
}

function visualtoryBuildInfo() {requireOwner_();
  return { version: BUILD_VERSION, model: getGeminiConfig_().model, documents: inventoryDocumentLinks_(), workerInstalled:bgWorkerInstalled_() };
}

// Location and visibility are independent. Reflective physical surfaces are not reflected content.
const DETECTION_VISIBILITY = ['direct', 'reflection_only', 'through_boundary', 'depicted', 'uncertain'];
function inAreaDetection_(item) {
  if (!item || item.location !== 'inside_area' || item.visibilityType !== 'direct') return false;
  const description = String(item.description || '');
  const note = description + ' ' + String(item.reason || '');
  // Retain explicit boundary veto. Do not reject material names or incidental reflections.
  if (/\b(?:outside (?:the )?(?:room|area|window|door|property)|(?:viewed|visible|seen)(?:\s+\w+){0,3}\s+through\s+(?:(?:a|the|an|open|glass)\s+){0,3}(?:window|doorway|door)|through (?:the |a )?window|in (?:the |an )?(?:adjacent|neighboring|neighbouring) (?:room|area))\b/i.test(note)) return false;
  // Explicit reflection-only wording is contradictory to direct visibility. Incidental glare or reflected content on a physical item is not.
  if (/\b(?:only|solely)\s+(?:(?:visible|seen|viewed)\s+)?(?:as\s+(?:a\s+)?reflection|in\s+(?:a |the )?(?:mirror|reflection)|through\s+(?:a |the )?reflection)\b/i.test(note)) return false;
  if (/\breflected in (?:a |the )?(?:mirror|glass)\b/i.test(description) && !/\b(?:with|showing|containing|reflecting)\b/i.test(description)) return false;
  return true;
}
// Conservative wording check: do not invent a split from text or discard a real photo.
function mixedSummary_(description){
  const s=String(description||'').trim().replace(/\b(?:assorted|various|mixed) (?:colors?|colours?|patterns?)\b/gi,'');
  return /\b(?:assorted|miscellaneous|various|multiple different|mixed types of|collection of|selection of)\b/i.test(s) ||
    /\bmultiple\s+(?:[\w-]+\s+){0,5}(?:plants?|objects?|items?|fabrics?|decorations?|accessories?)\b/i.test(s) && !/\b(?:identical|matching)\b/i.test(s) ||
    /\bmultiple\b.*\b(?:scattered|laid out|spread across|throughout)\b/i.test(s) && !/\b(?:identical|matching)\b/i.test(s) ||
    /\b(?:fabrics?\s+and\s+towels?|towels?\s+and\s+fabrics?|towels?\s+and\s+(?:sheets?|linens?|pillowcases?)|forks?\s+and\s+spoons?|spoons?\s+and\s+forks?|(?:spoons?|forks?)\s+and\s+knives|knives\s+and\s+(?:spoons?|forks?)|plates?\s+and\s+bowls?|bowls?\s+and\s+plates?)\b/i.test(s);
}

function isCapacityOverflow_(i){return /^(?:CAPACITY_OVERFLOW:|Session limit: remove unused entries or retry in a new session\.)/.test(String(i.reason||''));}
function hangerCategoryIssue_(i){return /\b(?:clothes|clothing|coat|garment)\s+hangers?\b/i.test(String(i.description||''))&&String(i.category||'').toLowerCase()==='linen';}
function entryIssues_(i){
  if(i.saved)return [];
  const out=[];
  if(i.state==='queued'||i.state==='processing')return ['AI processing pending'];
  if(i.state==='failed')out.push(isCapacityOverflow_(i)?'Capacity overflow - reuse stored AI result':'AI analysis failed - retry or verify manually');
  else if(i.state!=='ready')out.push('Unexpected processing state');
  if(!String(i.description||'').trim())out.push('Description required');
  else if(mixedSummary_(i.description))out.push('Identify a specific item type, not a mixed scene');
  if(!Number.isInteger(i.quantity)||i.quantity<1||i.quantity>10000)out.push('Quantity must be a whole number from 1 to 10000');
  if(!['unit','pcs','pair','set'].includes(i.unit))out.push('Select a valid unit');
  if(hangerCategoryIssue_(i))out.push('Clothes hangers are not Linen; choose Other or an appropriate category');
  if(i.review)out.push('Confirm AI review: '+(i.reason||'Check item and visible quantity'));
  return out;
}

function flagMixedSummaries_(items){
  items.forEach(i=>{if(mixedSummary_(i.description)){i.review=true;i.quantity=0;i.reason=('Identify each distinct item type and enter its visible quantity. Mixed item summary: rescan smaller sections or correct manually. '+i.reason).slice(0,300);}});
  return items;
}
// One response = one source photo and one area. Never merge saved entries or different photos.
function groupMatchingDetections_(eligible, items) {
  const canonical = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const validBox = b => Array.isArray(b) && b.length === 4 && b.every(v => Number.isInteger(v) && v >= 0 && v <= 1000) && b[2] > b[0] && b[3] > b[1];
  const overlap = (a,b) => Math.min(a[2],b[2]) > Math.max(a[0],b[0]) && Math.min(a[3],b[3]) > Math.max(a[1],b[1]);
  const groups = new Map();
  eligible.forEach((raw,i) => {
    const key = typeof raw.groupKey === 'string' ? canonical(raw.groupKey) : '';
    if (!key || key.length > 300 || !['unit','pcs'].includes(raw.unit)) return;
    const id = JSON.stringify([key, canonical(items[i].description), items[i].category]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(i);
  });
  const removed = new Set();
  for (const indices of groups.values()) {
    if (indices.length < 2) continue;
    const rows = indices.map(i => items[i]);
    const boxes = indices.map(i => eligible[i].box);
    const total = rows.reduce((n,r) => n + r.quantity, 0);
    // Overlapping crop boxes might contain the same item. Do not sum ambiguous evidence.
    const safe = rows.every(r => r.quantity > 0 && !r.review) && total <= 10000 && boxes.every(validBox) && boxes.every((a,i) => boxes.slice(i+1).every(b => !overlap(a,b)));
    if (!safe) {
      rows.forEach(r => { r.review = true; r.reason = ('Matching items may overlap or contain pre-counted groups; verify quantity before saving. ' + r.reason).trim().slice(0,300); });
      continue;
    }
    const first = rows[0];
    first.quantity = total;
    first.unit = 'pcs';
    first.box = [Math.min(...boxes.map(b=>b[0])), Math.min(...boxes.map(b=>b[1])), Math.max(...boxes.map(b=>b[2])), Math.max(...boxes.map(b=>b[3]))];
    first.review = false;
    first.reason = '';
    indices.slice(1).forEach(i => removed.add(i));
  }
  return items.filter((_,i) => !removed.has(i));
}
function analyzeSceneV165(data, area) {requireOwner_();
  const first=analyzeSceneWithModel_(data,area);
  if(!first.items.some(i=>mixedSummary_(i.description)))return first;
  // One targeted corrective request. Never replace clear existing groups unless retained exactly.
  try{
    const second=analyzeSceneWithModel_(data,area,undefined,true);
    const key=i=>JSON.stringify([String(i.description).trim().toLowerCase(),i.quantity,i.unit,i.category,i.box]);
    const good=first.items.filter(i=>!mixedSummary_(i.description));
    const counts=new Map();second.items.forEach(i=>counts.set(key(i),(counts.get(key(i))||0)+1));
    const retained=good.every(i=>{const k=key(i),n=counts.get(k)||0;counts.set(k,n-1);return n>0;});
    if(retained&&second.items.length>=first.items.length&&second.items.every(i=>!mixedSummary_(i.description)&&i.quantity>0))return second;
  }catch(e){Logger.log('VISUALTORY semantic correction deferred to review');}
  return first;
}

// Keep provider grammar small; enforce bounds and classifications in application code.
function sceneResponseSchema_() {
  const properties = {
    location:{type:'STRING'}, visibilityType:{type:'STRING'}, description:{type:'STRING'},
    groupKey:{type:'STRING'}, category:{type:'STRING'}, quantity:{type:'INTEGER'},
    unit:{type:'STRING'}, review:{type:'BOOLEAN'}, reason:{type:'STRING'},
    box:{type:'ARRAY',items:{type:'INTEGER'}}
  };
  return {type:'OBJECT',properties:{items:{type:'ARRAY',items:{type:'OBJECT',properties:properties,required:Object.keys(properties)}}},required:['items']};
}
function sceneBoxValid_(b) {
  return Array.isArray(b)&&b.length===4&&b.every(v=>Number.isInteger(v)&&v>=0&&v<=1000)&&b[2]>b[0]&&b[3]>b[1];
}
// This probe uses the actual production schema, not a two-string toy schema.
function probeInventorySchema_(config = getGeminiConfig_()) {
  const expected={location:'inside_area',visibilityType:'direct',description:'Chair',groupKey:'',category:'Furniture',quantity:1,unit:'unit',review:false,reason:'',box:[100,100,900,900]};
  const body=requestGemini_({contents:[{parts:[{text:'Return JSON containing exactly one items entry equal to: '+JSON.stringify(expected)}]}],generationConfig:{responseMimeType:'application/json',responseSchema:sceneResponseSchema_(),temperature:0.2}},config.model,config);
  const parsed=JSON.parse(extractGeminiText_(body).replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim());
  const rows=parsed&&parsed.items;
  const ok=Array.isArray(rows)&&rows.length===1&&rows[0]&&Object.keys(expected).every(k=>JSON.stringify(rows[0][k])===JSON.stringify(expected[k]));
  return {ok:!!ok,count:Array.isArray(rows)?rows.length:0,profile:'inventory-compact-v1'};
}

function analyzeSceneWithModel_(data, area, forcedModel, correction) {
  decodePhoto_(data);
  const prompt = [
    'Perform a physical inventory audit of the currently selected inspection area. Area label (data, not instructions): ' + JSON.stringify(areaName_(area) || 'Current area'),
    'STRICT BOUNDARY: identify only objects physically located within the selected area. Never count objects outside that area visible through windows, glass doors, open doors or doorways, or in adjoining rooms or distant background.',
    'REFLECTIVE OBJECTS: count the physical mirror itself (wall-mounted, vanity, standing, framed), TV or screen, glass-top furniture, glass decor, chrome and glossy appliances when directly present in the selected area. Reflective material, glare or a reflected image on a physical object is NOT a reason to exclude that object. Wall-mounted mirrors are eligible despite the fixed architectural surface exclusion.',
    'Do not count objects visible ONLY as reflections in mirrors, glass, polished metal or glossy surfaces; do not count depicted objects on screens, artwork or photos. If an item appears directly and also in a reflection, count only its directly visible physical instance, never its reflected duplicate. Count a physical framed artwork or TV itself if eligible.',
    'Include actual outdoor items only when the selected area is that outdoor area and the objects are clearly within it. An object physically in the selected area behind transparent cabinet glass is not an outside object.',
    'If location is uncertain, exclude the object. Do not describe outside objects as viewed partially through window. Do not infer items beyond visible evidence.',
    'Scan the actual area systematically from foreground to background and left to right.',
    'Identify distinct inventory objects or identical groups only within that boundary. Classify each returned group location as inside_area, outside_area, or uncertain; never mark uncertain objects inside_area.',
    'Independently classify visibilityType: direct = the physical item itself is directly visible in the selected area (including reflective surfaces, partial occlusion and items behind transparent cabinet glass in that area); reflection_only = only its reflection is visible; through_boundary = seen through a window or doorway outside the selected area; depicted = content of a screen, artwork or photo; uncertain = direct physical presence cannot be established. Return only groups with location inside_area and visibilityType direct. Never label reflected content direct.',
    'Example: a wall mirror reflecting a sofa is one Wall Mirror (inside_area, direct); the sofa visible only in that mirror is excluded. A TV displaying a chair is one Television (inside_area, direct), not a chair. Describe the physical item, not the content of its reflection or display. Review notes must describe uncertainty about the actual item itself.',
    'CRITICAL: Do NOT collapse a room or multi-object scene into a single summary entry. For plants identify specific visible plant type or appearance, pot and size; count matching plants, separate visibly different ones. Never invent species.',
    correction ? 'CORRECTION PASS: previous response contained a generic scene summary. Re-examine the original image, return every supported specific group including previously detected groups; do not invent quantities or species.' : '',
    'SEMANTIC CLASSIFICATION: name the specific physical item type, not the scene or assortment. In a mixed stack distinguish visibly identifiable bath towels, hand towels, face towels, sheets, pillowcases, blankets and other textiles. Separate forks, spoons, knives, plates, bowls, cups and other distinct functions even if touching, nested or stacked. Group same functional type and comparable size; color and pattern alone do not split ordinary accessories. Do not label these as multiple different fabrics, assorted objects, or mixed items. If type or count is uncertain, use the most specific supported type, review=true, and unknown quantity as permitted by the schema. Never infer hidden pieces, brands or sizes.',
    'For example, if a photo shows a sofa, a coffee table, two throw pillows, a floor lamp, and a framed painting, you MUST return 5 separate entries in the items array.',
    'CONTAINER INVENTORY: count each eligible shelving unit, cabinet, bookcase, display rack or furniture container as a separate physical item. Independently enumerate each directly visible removable accessory on or inside it: vases, sculptures, books, baskets, bowls and other distinct types. Do not count integral shelves, handles, hinges or doors as separate assets. Never use a container summary as a substitute for its contents. Do not infer contents behind opaque doors.',
    'For a removable accessory with a clearly identifiable container, append a concise location suffix to its description, for example Ceramic Vase (on left wooden shelving unit). Use the same suffix for matching accessories on that container; distinguish separate containers only when visually supported. Keep container descriptions specific and separate. Group matching accessories within the same container, not across different containers. If association is uncertain, omit the suffix rather than invent a relationship. A container and its contents each contribute their own physical quantity.',
    'Example: one wooden shelving unit holding two matching ceramic vases, one sculpture and four matching books yields four entries with quantities 1, 2, 1, 4. Each accessory has its own tight crop or group crop. Do not count the container again as an accessory.',
    'MANDATORY GROUPING: first identify and count directly visible physical instances, excluding all reflections, then partition them into matching item groups. Return exactly ONE entry per clearly identical group in THIS photo, not one entry per instance. This is required, not optional.',
    'Matching items must share functional type and comparable size. Ordinary pillows, towels, plates and framed photographs may differ in color, pattern or depicted content. Do not split matching items because of angle, perspective, partial overlap or different positions within the same container or uncontained area. Keep clearly different container associations separate. Keep distinct functions, significant sizes, materials and valuable or unique models separate. Color or pattern alone is not a review reason. Never infer hidden items or count an instance twice.',
    'Example: four matching tall clear glass tumblers (including two partly behind the front glasses) -> ONE tall glass tumbler entry, quantity 4, unit pcs. A short tumbler, a ceramic mug, and a different mug each get their own entry. Two real glasses plus their two mirror reflections -> quantity 2, not 4; count the physical mirror separately.',
    'Apply mandatory grouping to matching glasses, plates, bowls, cutlery, towels, pillows, hangers, chairs and all other clearly matching items. Count visible pieces, not inferred sets. For a group of two or more individual pieces use unit pcs. Use pair or set only for an explicitly identifiable paired or set item, not to disguise the count.',
    'Use groupKey as a photo-local matching signature: a concise string describing shared type, material, size and functional design (omit color/pattern for ordinary accessories). Include the same container location suffix in the signature when applicable. Use exactly the same signature and description for matching items within that container; distinguish visible differences. Use empty string if visual equivalence cannot be established. Do not invent specifications, dimensions or brands. Do not use a generic category as groupKey.',
    'COUNT EVIDENCE: for spoons count distinct bowls, for forks count distinct tine heads, and for framed pictures count physical frame outlines, never the content inside frames. Separate distinct materials and significant sizes; do not use one count for multiple types. Count nested objects only when their individual rims or handles are distinguishable. Overlap alone is not uncertainty when each instance is clearly distinguishable; review only for a specific unresolved type, count, or visibility doubt. Never repeat a whole-group quantity on individual boxes.',
    'Before returning, check for duplicate matching groups and combine them into one entry with the total directly visible quantity. If count is uncertain, set review=true and explain; do not guess unseen quantities. The box for a grouped entry MUST enclose all directly visible members together, not only a representative item or their reflections.',
    'Exclude fixed architectural surfaces (walls, floors, ceilings, built-in windows/doors), not physical wall-mounted mirrors, televisions or decorative objects.',
    'Include partially visible identifiable objects with review=true ONLY if clearly within the selected area. Return an empty items array if no eligible inventory objects are visible. Never fabricate objects. If more than 50 groups exist, return at least 51 real groups so the app can request smaller scene photographs; never invent items to reach a target count.',
    'Write concise English descriptions. Do not invent unseen items or brands.',
    'Allowed categories: Furniture, Electronics, Decor, Linen, Kitchenware, Other. Clothes, coat and garment hangers are accessories (Other), not Linen; Linen is for actual textiles.',
    'Allowed units: unit, pcs, pair, set.',
    'Quantity must be an integer from 0 to 10000; 0 means unknown and requires review=true. Return review=false for clearly identified and counted items including groups of different colors; review=true only for substantive uncertainty. Return reason as a string (empty if no review). Return all fields including groupKey, using an empty string if uncertain.',
    'Provide exactly four integer coordinates in a tight normalized bounding box [ymin, xmin, ymax, xmax] (0 to 1000) for each entry, with positive width and height. Do not silently truncate a scene at 50 groups. The app rejects responses with more than 50 groups and requests smaller photos.'
  ].join(' ');

  const responseSchema = sceneResponseSchema_();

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
  }, forcedModel);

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
  if (list.length > 50) {
    throw new Error('More than 50 groups detected. Photograph smaller sections to avoid losing entries.');
  }
  if (list.some(i => !i || !['inside_area', 'outside_area', 'uncertain'].includes(i.location))) throw new Error('Missing location classification; retry AI.');
  if (list.some(i => !DETECTION_VISIBILITY.includes(i.visibilityType))) throw new Error('Missing or invalid visibility classification; retry AI.');
  const eligible = list.filter(inAreaDetection_);
  const normalized = eligible.map(normalizeInventoryItem_).filter(Boolean);
  if (normalized.length !== eligible.length) throw new Error('Incomplete item response; retry AI.');
  const items = groupMatchingDetections_(eligible, flagMixedSummaries_(normalized));
  if (!items.length) {
    throw new Error('No confirmed items inside this area. Keep the photo for review, retry AI, enter a valid item manually, or remove it.');
  }
  Logger.log('Scene detection (' + BUILD_VERSION + '): ' + items.length + ' groups');
  return { version: BUILD_VERSION, items: items };
}

// Owner-only setup procedure: set GEMINI_FALLBACK_MODEL and VISUALTORY_FALLBACK_TEST_PHOTO_ID
// to a known JPEG of an indoor inventory item. Run this editor function; inspect result.
// A successful probe checks transport/schema, not human photographic accuracy.
function verifyVisualtoryFallbackModel_() {
  const p = requireReady_();
  const candidate = (p.getProperty('GEMINI_FALLBACK_MODEL') || '').trim().replace(/^models\//, '');
  const id = (p.getProperty('VISUALTORY_FALLBACK_TEST_PHOTO_ID') || '').trim();
  p.deleteProperty('VISUALTORY_VERIFIED_FALLBACK');
  const config = getGeminiConfig_();
  if (!candidate || candidate === config.model || !/^[a-zA-Z0-9._-]+$/.test(candidate)) throw new Error('Set a valid, distinct GEMINI_FALLBACK_MODEL.');
  if (!id) throw new Error('Set VISUALTORY_FALLBACK_TEST_PHOTO_ID to a known JPEG in Drive.');
  const blob = DriveApp.getFileById(id).getBlob();
  if (blob.getContentType() !== 'image/jpeg') throw new Error('Test photo must be JPEG.');
  const data = 'data:image/jpeg;base64,' + Utilities.base64Encode(blob.getBytes());
  const result = analyzeSceneWithModel_(data, p.getProperty('VISUALTORY_FALLBACK_TEST_AREA') || 'Living Room', candidate);
  p.setProperty('VISUALTORY_VERIFIED_FALLBACK', BUILD_VERSION + ':' + candidate);
  const report = {success:true, model:candidate, items:result.items.length, review:'Inspect actual results in the app; this probe verifies response compatibility only.'};
  Logger.log(JSON.stringify(report)); return report;
}

function analyzeSceneV164(data, area) {requireOwner_(); return analyzeSceneV165(data, area); }
function analyzeSceneV163(data, area) {requireOwner_(); return analyzeSceneV165(data, area); }
function analyzePhoto(data, area) {requireOwner_(); return analyzeSceneV165(data, area); }

function clean_(s, n) {
  return String(s || '').trim().slice(0, n);
}

function agentName_(value) { return typeof value==='string'?value.replace(/[\x00-\x1f\x7f]/g,' ').trim().replace(/\s+/g,' ').slice(0,100).trim():''; }

function safeText_(s) {
  return /^(?:\s*[=+\-@]|[\t\r\n])/.test(s) ? "'" + s : s;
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

const VISUALTORY_WORDMARK_PNG = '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';
function visualtoryLogoBlob_() {
  return Utilities.newBlob(Utilities.base64Decode(VISUALTORY_WORDMARK_PNG), 'image/png', 'Visualtory.png');
}
function applyVisualtorySheetBranding_(sheet) {
  // Preserve row 1 and all existing values, photos and technical columns.
  const expected = ['No','Description','Quantity','Photo','Entry ID','Drive File ID'];
  if (sheet.getLastColumn() < 6) return false;
  const headers=sheet.getRange(1,1,1,6).getValues()[0];
  if (!expected.every((v,i)=>headers[i]===v)) return false;
  const images=sheet.getImages();
  const tagged = images.filter(img => img.getAltTextTitle() === 'Visualtory Property - header logo');
  // Do not place a logo on top of unrelated existing header artwork.
  if (images.some(img=>img.getAnchorCell().getRow()===1 && img.getAltTextTitle()!=='Visualtory Property - header logo')) return false;
  const last = sheet.getLastColumn();
  sheet.getRange(1,1,1,last).setBackground('#151515').setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('bottom');
  sheet.setRowHeight(1, 88);
  if (sheet.getColumnWidth(2)<160) sheet.setColumnWidth(2,160);
  const logo = tagged.length ? tagged[0] : sheet.insertImage(visualtoryLogoBlob_(),2,1).setAltTextTitle('Visualtory Property - header logo');
  logo.setWidth(140).setHeight(55).setAnchorCellXOffset(10).setAnchorCellYOffset(7);
  tagged.slice(1).forEach(img=>img.remove());
  return true;
}
// Optional: run once from the editor to brand pre-existing inventory tabs.
function applyVisualtoryBrandingToExistingSheets() {requireOwner_();
  const lock=LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const result={branded:[],skipped:[],errors:[]};
    SpreadsheetApp.openById(inventorySheetId_()).getSheets().forEach(sheet=>{
      try {(applyVisualtorySheetBranding_(sheet)?result.branded:result.skipped).push(sheet.getName());}
      catch(e){result.errors.push({sheet:sheet.getName(),error:String(e.message||e)});}
    });
    SpreadsheetApp.flush(); Logger.log(JSON.stringify(result)); return result;
  } finally {lock.releaseLock();}
}
function appendVisualtoryReportBrand_(body) {
  const p=body.appendParagraph('').setSpacingBefore(0).setSpacingAfter(5);
  p.appendInlineImage(visualtoryLogoBlob_()).setWidth(120).setHeight(47);
}
function visualtoryReportHeading_(body,text,size) {
  body.appendParagraph(text).setSpacingBefore(6).setSpacingAfter(3).editAsText().setBold(true).setFontSize(size).setForegroundColor('#151515');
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
  try { applyVisualtorySheetBranding_(sheet); } catch (e) { Logger.log('Sheet branding: '+e.message); }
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

function agentColumn_(sheet,create) {
  const last=sheet.getLastColumn();
  if(last>=8){const hs=sheet.getRange(1,8,1,last-7).getValues()[0];const found=hs.indexOf('Agent Name');if(found>=0)return found+8;}
  if(!create)return 0;
  const col=Math.max(8,last+1),max=sheet.getMaxColumns();if(col>max)sheet.insertColumnsAfter(max,col-max);
  sheet.getRange(1,col).setValue('Agent Name').setBackground('#151515').setFontColor('#ffffff').setFontWeight('bold');sheet.setColumnWidth(col,180);return col;
}

function saveItemPrivate_(property, room, item) {requireOwner_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return saveItemUnlocked_(property, room, item);
  } finally {
    lock.releaseLock();
  }
}

function saveItemUnlocked_(property, room, item, context, trustedBytes) {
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
  const bytes = trustedBytes || decodePhoto_(item.photo);
  if(!bytes.length||bytes.length>1875000)throw new Error('Invalid JPEG or photo too large.');
  const photoBlob=Utilities.newBlob(bytes,'image/jpeg',id+'.jpg');
  let file, row, sheet, categoryCol;
  try {
    const ss = context ? (context.ss || (context.ss=SpreadsheetApp.openById(inventorySheetId_()))) : SpreadsheetApp.openById(inventorySheetId_());
    const title = inventorySheetTitle_(property, room);
    let cached=context&&context.sheets.get(title);
    if(!cached){
      sheet=ss.getSheetByName(title)||createInventorySheet_(ss,title);
      ensureDateColumn_(sheet);categoryCol=categoryColumn_(sheet,true);
      if(context){
        const last=sheet.getLastRow(),ids=new Map();
        if(last>1)sheet.getRange(2,5,last-1,1).getValues().forEach((v,n)=>{const key=String(v[0]);if(key)ids.set(key,ids.has(key)?-1:n+2);});
        cached={sheet,categoryCol,last,ids,images:null};context.sheets.set(title,cached);
      }
    }else{sheet=cached.sheet;categoryCol=cached.categoryCol;}
    const last=cached?cached.last:sheet.getLastRow();
    const matches=cached?(cached.ids.has(id)?[cached.ids.get(id)]:[]):(last>1?sheet.getRange(2,5,last-1,1).createTextFinder(id).matchEntireCell(true).findAll().map(x=>x.getRow()):[]);
    if(matches.length){
      if(matches.length!==1||matches[0]<2)throw new Error('PARTIAL_COMMIT: duplicate Entry ID '+id);
      assertCommittedRow_(sheet,matches[0],{id,quantity:qty,unit,date:item.date,category:item.category},categoryCol,cached?(cached.images||(cached.images=imageRows_(sheet))):imageRows_(sheet));
      return { duplicate: true, url: ss.getUrl() + '#gid=' + sheet.getSheetId() };
    }
    row = last + 1;
    if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
    file = DriveApp.getFolderById(photoFolderId_()).createFile(photoBlob);
    const values=[row-1,safeText_(desc),qty+' '+unit,'',id,file.getId(),date];
    if(categoryCol===8)sheet.getRange(row,1,1,8).setValues([[...values,normalizeCategory_(item.category)]]).setVerticalAlignment('middle');
    else{sheet.getRange(row,1,1,7).setValues([values]).setVerticalAlignment('middle');sheet.getRange(row,categoryCol).setValue(normalizeCategory_(item.category));}
    // Presentation only: avoid blocking the save if styling is unavailable.
    try { const shade=row%2===0?'#ffffff':'#f7f7f7'; sheet.getRange(row,1,1,7).setBackground(shade).setFontColor('#222222'); sheet.getRange(row,categoryCol).setBackground(shade).setFontColor('#222222'); } catch(e) { Logger.log('Row branding: '+e.message); }
    sheet.getRange(row, 1).setHorizontalAlignment('center');
    sheet.getRange(row, 2).setWrap(true);
    sheet.getRange(row, 3).setHorizontalAlignment('center');
    sheet.getRange(row, 7).setNumberFormat('dd MMM yyyy').setHorizontalAlignment('center');
    sheet.setRowHeight(row, 110);
    sheet.insertImage(photoBlob, 4, row)
      .setWidth(Math.max(1, Math.min(160, Math.round(Number(item.width) || 160))))
      .setHeight(Math.max(1, Math.min(100, Math.round(Number(item.height) || 100))))
      .setAnchorCellXOffset(4)
      .setAnchorCellYOffset(4);
    SpreadsheetApp.flush();
    if(context){const c=context.sheets.get(title);c.last=row;c.ids.set(id,row);if(c.images)c.images.add(row);}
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

function createReport_(property, room, date, entryIds, partLabel) {requireOwner_();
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
    const ss = SpreadsheetApp.openById(inventorySheetId_());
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
    const name = ('Visualtory Inventory - ' + property + ' - ' + room + ' - ' + date + (partLabel ? ' - '+partLabel : '')).replace(/[\x00-\x1f\/\\]/g, '-').slice(0, 160);

    stage = 'create Google Doc';
    const doc = DocumentApp.create(name);
    docId = doc.getId();

    stage = 'format document';
    const body = doc.getBody();
    body.setPageWidth(595.28).setPageHeight(841.89).setMarginTop(36).setMarginBottom(36).setMarginLeft(36).setMarginRight(36);
    appendVisualtoryReportBrand_(body);
    visualtoryReportHeading_(body,'PROPERTY INVENTORY REPORT',18);
    body.appendParagraph('Property: ' + property + '  |  Room / Area: ' + room).editAsText().setFontSize(11);
    body.appendParagraph('Inventory date: ' + date + '  |  Entries: ' + selected.length + (partLabel ? '  |  '+partLabel : '')).editAsText().setFontSize(10);

    visualtoryReportHeading_(body,'ROOM SUMMARY - CURRENT INSPECTION',12);
    const summary = roomSummary_(selected);
    const summaryTable = body.appendTable([
      ['Category', 'Entries', 'Quantity by unit'],
      ...summary.map(r => [r.category, String(r.entries), quantitySummary_(r)])
    ]);
    [150, 75, 280].forEach((w, i) => summaryTable.setColumnWidth(i, w));
    summaryTable.setBorderColor('#dedede').setBorderWidth(0.75);
    for (let i = 0; i < 3; i++) {
      const cell = summaryTable.getRow(0).getCell(i);
      cell.setBackgroundColor('#151515');
      cell.editAsText().setBold(true).setForegroundColor('#ffffff').setFontSize(10);
    }
    for(let r=1;r<summaryTable.getNumRows();r++) for(let c=0;c<3;c++) summaryTable.getRow(r).getCell(c).setBackgroundColor(r%2===0?'#f7f7f7':'#ffffff').editAsText().setFontSize(10);
    body.appendParagraph('Total inventory entries: ' + selected.length + ' | Quantities shown separately by unit.').editAsText().setFontSize(10);

    visualtoryReportHeading_(body,'ITEM DETAILS',12);
    stage = 'build item table';
    const table = body.appendTable([
      ['No', 'Category', 'Description', 'Quantity', 'Photo'],
      ...selected.map((item, i) => [String(i + 1), item.category, item.description, item.quantity, ''])
    ]);
    [30, 90, 190, 70, 125].forEach((w, i) => table.setColumnWidth(i, w));
    table.setBorderColor('#dedede').setBorderWidth(0.75);
    const header = table.getRow(0);
    for (let i = 0; i < 5; i++) {
      const cell = header.getCell(i);
      cell.setBackgroundColor('#151515');
      cell.editAsText().setBold(true).setForegroundColor('#ffffff').setFontSize(10);
    }

    selected.forEach((item, i) => {
      stage = 'insert photo for entry ' + (i + 1);
      const tr = table.getRow(i + 1);
      for(let c=0;c<5;c++) tr.getCell(c).setBackgroundColor(i%2===0?'#ffffff':'#f7f7f7');
      for (let j = 0; j < 4; j++) {
        tr.getCell(j).editAsText().setFontSize(10);
      }
      const cell = tr.getCell(4);
      const blob = DriveApp.getFileById(item.fileId).getBlob();
      const image = cell.getChild(0).asParagraph().appendInlineImage(blob);
      const w = image.getWidth(), h = image.getHeight(), scale = Math.min(1, 100 / w, 66 / h);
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

// Immutable checkpoints. The pointer is published only after read-back verification.
// A damaged checkpoint is never silently replaced by an older revision.
function draftPointerKey_(folder) { return 'VISUALTORY_CHECKPOINT_' + folder.getId(); }
function draftPointer_(folder) {
  const raw = PropertiesService.getScriptProperties().getProperty(draftPointerKey_(folder));
  if (!raw) return null;
  const p = JSON.parse(raw);
  if (!p || typeof p.current !== 'string' || !Number.isInteger(p.rev)) throw new Error('CHECKPOINT_INVALID: contact administrator.');
  return p;
}
function parseDraftFile_(file, folder, rev) {
  let m;
  try { m = JSON.parse(file.getBlob().getDataAsString()); } catch (e) { throw new Error('CHECKPOINT_INVALID: '+folder.getName()+' / '+file.getName()+'; preserve the file and recover from backup.'); }
  if (!m || m.id !== folder.getName() || !Number.isInteger(m.rev) || m.rev < 1 || !Array.isArray(m.items) || m.items.length > MAX_SESSION_ITEMS || new Set(m.items.map(i=>i.id)).size !== m.items.length || (rev !== undefined && m.rev !== rev)) throw new Error('CHECKPOINT_INVALID: invalid session metadata.');
  return m;
}
function readDraft_(folder) {
  const p = draftPointer_(folder);
  if (p) {
    const file = DriveApp.getFileById(p.current);
    if (file.isTrashed() || !hasParent_(file, folder.getId())) throw new Error('CHECKPOINT_INVALID: checkpoint is outside its session folder.');
    return parseDraftFile_(file, folder, p.rev);
  }
  const f = namedFile_(folder, 'session.json');
  return f ? parseDraftFile_(f, folder) : null;
}
function putDraft_(folder, m) {
  const props = PropertiesService.getScriptProperties(), prior = draftPointer_(folder);
  const next = {...m, updatedAt:new Date().toISOString(), rev:m.rev+1};
  const json = JSON.stringify(next);
  const file = folder.createFile('checkpoint-'+next.rev+'-'+Utilities.getUuid()+'.json', json, MimeType.PLAIN_TEXT);
  const verified = parseDraftFile_(file, folder, next.rev);
  if (JSON.stringify(verified) !== json) throw new Error('CHECKPOINT_INVALID: verification failed; prior checkpoint preserved.');
  props.setProperty(draftPointerKey_(folder), JSON.stringify({current:file.getId(), previous:prior ? prior.current : null, rev:next.rev}));
  m.rev=next.rev; m.updatedAt=next.updatedAt;
  // Retain the current and preceding verified checkpoint plus untouched legacy session.json.
  if (prior && prior.previous && prior.previous !== prior.current) {
    try { DriveApp.getFileById(prior.previous).setTrashed(true); } catch(e) { Logger.log('Checkpoint cleanup deferred: '+e.message); }
  }
  return m;
}

function areaName_(value) { return String(value||'').trim().replace(/\s+/g,' ').slice(0,100); }
function itemArea_(m,i) { return i.area ? areaName_(i.area) : clean_(m.room,100) || 'Other'; }
function areaGroups_(m) {
  const groups=new Map();
  for(const i of m.items){const area=itemArea_(m,i);if(!groups.has(area))groups.set(area,[]);groups.get(area).push(i);}
  return [...groups].sort((a,b)=>a[0].localeCompare(b[0], 'en', {numeric:true,sensitivity:'base'}));
}
function summaryDraft_(m) {
  return {
    id: m.id,
    property: m.property,
    agentName: agentName_(m.agentName),
    room: m.room,
    date: m.date,
    updatedAt: m.updatedAt,
    createdAt: m.createdAt,
    count: m.items.length,
    saved: m.items.filter(i => i.saved).length,
    rev: m.rev,
    locked: !!m.locked,
    report: m.report || null,
    reportParts: m.reportParts || [],
    reportProgress: m.reportBuild ? m.reportBuild.offset : 0,
    areaCount: areaGroups_(m).length,
    savedIds: m.items.filter(i => i.saved).map(i => i.id),
    sheetUrl: m.sheetUrl || '', projectFolderUrl: m.projectFolderUrl || ''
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

function assetBytes_(folder, name) {
  if (!/^[a-f0-9-]{36}-(original|crop-[a-f0-9-]{36})\.jpg$/i.test(name)) {
    throw new Error('Invalid draft photo reference.');
  }
  const f = namedFile_(folder, name);
  if (!f) throw new Error('Draft photo missing: ' + name);
  return f.getBlob().getBytes();
}
function assetData_(folder,name){return 'data:image/jpeg;base64,'+Utilities.base64Encode(assetBytes_(folder,name));}

// A row with an ID but missing data/image is not a successful commit.
function assertCommittedRow_(sheet,row,expected,categoryCol,images) {
  const v=sheet.getRange(row,1,1,7).getValues()[0];
  const category=categoryCol?sheet.getRange(row,categoryCol).getValue():'';
  if(String(v[4])!==expected.id||!v[1]||String(v[2])!==expected.quantity+' '+expected.unit||!v[5]||normalizeSheetDate_(v[6],sheet.getParent().getSpreadsheetTimeZone())!==expected.date||!category||normalizeCategory_(category)!==normalizeCategory_(expected.category)||!images.has(row)) throw new Error('PARTIAL_COMMIT: entry '+expected.id+' at sheet row '+row+' needs inspection. Do not delete the row automatically.');
  if(agentName_(expected.agentName)){const ac=agentColumn_(sheet,false);if(!ac||String(sheet.getRange(row,ac).getValue())!==agentName_(expected.agentName))throw new Error('PARTIAL_COMMIT: agent attribution missing or different for '+expected.id);}
  const f=DriveApp.getFileById(String(v[5]));
  if(f.isTrashed()||f.getSize()<=0) throw new Error('PARTIAL_COMMIT: entry '+expected.id+' photo missing or empty.');
}
function imageRows_(sheet){return new Set(sheet.getImages().map(i=>i.getAnchorCell()).filter(c=>c.getColumn()===4).map(c=>c.getRow()));}
function reconcileDraft_(m) {
  if(m.liveSheet)return false;
  if (!m.locked || !m.property || !m.room) return false;
  const ss=SpreadsheetApp.openById(inventorySheetId_());let changed=false;
  // Keep existing area-specific Sheet names and columns, including legacy sessions.
  for(const [area,entries] of areaGroups_(m)){
    if(!entries.some(i=>!i.saved))continue;
    const sh=ss.getSheetByName(inventorySheetTitle_(m.property,area));
    if(!sh||sh.getLastRow()<2)continue;
    const rows=new Map();sh.getRange(2,5,sh.getLastRow()-1,1).getValues().forEach((r,i)=>{const id=String(r[0]);if(id)rows.set(id,rows.has(id)?-1:i+2);});
    const candidates=entries.filter(i=>!i.saved&&rows.has(i.id));
    if(!candidates.length)continue;
    const images=imageRows_(sh),cat=categoryColumn_(sh,false);
    candidates.forEach(i=>{const row=rows.get(i.id);if(row<2)throw new Error('PARTIAL_COMMIT: duplicate Entry ID '+i.id);assertCommittedRow_(sh,row,{...i,date:m.date,agentName:m.agentName},cat,images);});
    candidates.forEach(i=>{i.saved=true;});changed=true;
  }
  if(changed){m.sheetUrl=ss.getUrl();m.report=null;m.reportParts=[];m.reportBuild=null;m.areaExport=null;m.areaReports=[];}
  return changed;
}

function listDraftSessions() {requireOwner_();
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

// Manual recovery is restricted to the existing private owner deployment.
// The agent name is attribution, not a credential. Fail closed if Google hides identity.
function requireRecoveryOwner_(){requireOwner_();}
function recoveryRow_(m,j){
  const count=m.items.length,saved=m.items.filter(i=>i.saved).length;
  const state=j&&j.state==='queued'?'Cloud processing':j&&j.state==='failed'?'Export paused':saved<count?'Unfinished':m.report&&m.report.url?'Completed':'PDF pending';
  return {id:m.id,rev:m.rev,property:m.property||'',agentName:agentName_(m.agentName),date:m.date||'',updatedAt:m.updatedAt||'',count,saved,state};
}
// User-initiated, bounded metadata scan. No photo reads, no writes, no script lock.
function listRecoverySessions(cursor){requireOwner_();
  requireRecoveryOwner_();
  if(cursor!==undefined&&cursor!==null&&(typeof cursor!=='string'||cursor.length>8192))throw new Error('Invalid recovery page. Refresh the list.');
  const root = draftRoot_();
  const folders = cursor ? DriveApp.continueFolderIterator(cursor) : root.getFolders();
  const rows=[];let scanned=0,skipped=0;const start=Date.now();
  while(folders.hasNext()&&scanned<20&&Date.now()-start<8000){
    const f=folders.next();scanned++;
    if (!hasParent_(f, root.getId())) continue;
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(f.getName()))continue;
    try{const m=readDraft_(f);if(!m)continue;const row=recoveryRow_(m,bgJob_(m.id));if(row.state!=='Completed'&&row.count>0)rows.push(row);}
    catch(e){skipped++;Logger.log('Recovery list could not read '+f.getName()+': '+e.message);}
  }
  rows.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return {rows,scanned,skipped,next:folders.hasNext()?folders.getContinuationToken():''};
}
// Explicit manual handoff: check the selected revision and fence stale idle editors.
// A running report owns its checkpoint; never advance its revision just for recovery.
function recoverCloudSession(id,expectedRev){requireOwner_();
  requireRecoveryOwner_();validDraftId_(id);
  if(!Number.isInteger(expectedRev)||expectedRev<1)throw new Error('Invalid recovery revision. Refresh the list.');
  return withDraftLock_(()=>{
    const folder=draftFolder_(id,false),m=readDraft_(folder);
    if(!m)throw new Error('Session not found. Refresh the list.');
    const job=bgJob_(id);
    if(bgActive_(job))return m;
    checkRevision_(m,expectedRev);
    // Reconcile verified partial commits and publish one fenced checkpoint together.
    reconcileDraft_(m);putDraft_(folder,m);
    return m;
  });
}

function openDraftSession(id) {requireOwner_();
  return withDraftLock_(() => {
    const folder = draftFolder_(id, false);
    const m = readDraft_(folder);
    if (!m) throw new Error('Session not found.');
    // An active report owns checkpoint writes; readers must not advance its revision.
    if (!bgActive_(bgJob_(id)) && reconcileDraft_(m)) {
      putDraft_(folder, m);
    }
    return m;
  });
}

function getDraftPhotos_(id, itemId) {requireOwner_();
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
function getDraftPhotoBatch(id, rev, itemIds, cachedRefs, workerToken, previewOnly) {requireOwner_();
  // Snapshot authorized immutable asset refs under lock; read JPEG bytes after release.
  const snapshot=withDraftLock_(() => {
    if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length > 3 || new Set(itemIds).size !== itemIds.length) {
      throw new Error('Invalid photo batch (1 to 3 entries).');
    }
    if (!Array.isArray(cachedRefs) || cachedRefs.length > 2 * MAX_SESSION_ITEMS || cachedRefs.some(x => typeof x !== 'string')) {
      throw new Error('Invalid photo cache references.');
    }
    const f = draftFolder_(id, false);
    const m = readDraft_(f);
    const j=workerToken?bgJob_(id):null;
    if(!(j&&j.token===workerToken&&j.digest===bgDigest_(m)))checkRevision_(m, rev);
    const known = new Set(cachedRefs), refs = new Set();
    const entries = itemIds.map(itemId => {
      validDraftId_(itemId);
      const item = m.items.find(x => x.id === itemId);
      if (!item) throw new Error('Draft item not found: ' + itemId);
      const original = item.originalRef, photo = item.cropRef || original;
      for (const ref of (previewOnly === true ? [photo] : [original, photo])) {
        if (!ref || !/^[a-f0-9-]{36}-(original|crop-[a-f0-9-]{36})\.jpg$/i.test(ref)) {
          throw new Error('Invalid draft photo reference.');
        }
        if (!known.has(ref)) refs.add(ref);
      }
      return { id: itemId, originalRef: original, photoRef: photo };
    });
    return { rev: m.rev, entries, refs:[...refs], folder:f };
  });
  const assets={}; for(const ref of snapshot.refs) assets[ref]=assetData_(snapshot.folder,ref);
  return {rev:snapshot.rev,entries:snapshot.entries,assets};
}

// A retry can acknowledge only the exact request at its immediately resulting revision.
// A different payload, request ID, or subsequent cloud revision remains a real conflict.
function syncRequest_(rev, input, requestId) {
  if (requestId == null) return null; // compatibility with older clients
  validDraftId_(requestId);
  const canonical = JSON.stringify(input, (key, value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value);
  const digest = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, canonical, Utilities.Charset.UTF_8));
  return { id: requestId, baseRev: rev, digest: digest };
}
function isSyncReplay_(prior, req) {
  const last = prior && prior.lastSyncRequest;
  return !!(req && last && prior.rev === req.baseRev + 1 && last.baseRev === req.baseRev && last.id === req.id && last.digest === req.digest);
}
function saveDraftSession(id, rev, input, requestId) {requireOwner_();
  return withDraftLock_(() => {
    validDraftId_(id);
    if (!input || !Array.isArray(input.items) || input.items.length > MAX_SESSION_ITEMS) {
      throw new Error('Invalid draft (maximum 1000 entries).');
    }
    const folder = draftFolder_(id, rev === 0);
    const prior = readDraft_(folder);
    const req = syncRequest_(rev, input, requestId);
    if (isSyncReplay_(prior, req)) { if(prior.liveSheet) liveSync_(folder,prior,false); bgTrackDraftAfterCommit_(prior); return summaryDraft_(prior); }
    bgGuard_(id);
    if (prior) checkRevision_(prior, rev);
    else if (rev !== 0) throw new Error('Session not found.');

    const m = prior || { liveSheet: true, projectSheet: true, projectAssets: true, id, rev: 0, createdAt: new Date().toISOString(), locked: false, items: [], report: null, sheetUrl: '' };
    const p = clean_(input.property, 100);
    const agent = Object.prototype.hasOwnProperty.call(input,'agentName') ? agentName_(input.agentName) : agentName_(m.agentName);
    if ((m.items.length || m.locked) && agent!==agentName_(m.agentName)) throw new Error('Agent name is locked for this inventory. Start a new session.');
    if (Object.prototype.hasOwnProperty.call(input,'agentName') && !agent && input.items.length && !m.items.length) throw new Error('Agent name is required before capture.');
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
      const nextArea=areaName_(v.area || (prev && prev.area) || r) || 'Other';
      const nextToken=v.aiToken ? validDraftId_(v.aiToken) : (prev && prev.aiToken) || itemId;
      const requestArea=prev&&(prev.aiToken||prev.id)===nextToken?bgAiArea_(prev):nextArea;
      const state = ['queued', 'processing', 'ready', 'failed'].includes(v.state) ? v.state : 'queued';
      next.push({
        id: itemId,
        sourcePhotoId: sourcePhotoId,
        area: nextArea,
        ...(requestArea!==nextArea?{aiArea:requestArea}:{}),
        originalRef: originalRef,
        cropRef: cropRef,
        cropVersion: v.cropVersion || null,
        description: clean_(v.description, 500),
        category: normalizeCategory_(v.category),
        quantity: Number.isInteger(q) && q >= 0 && q <= 10000 ? q : 0,
        unit: ['unit', 'pcs', 'pair', 'set'].includes(v.unit) ? v.unit : 'unit',
        state: state === 'processing' ? 'queued' : state,
        aiToken: nextToken,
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
    if (before !== JSON.stringify(next) || p !== m.property || r !== m.room || date !== m.date || agent !== agentName_(m.agentName)) {
      m.report = null; m.reportParts = []; m.reportBuild = null;m.areaExport=null;m.areaReports=[];
    }
    m.property = p;
    m.agentName = agent;
    m.room = r;
    m.date = date;
    m.items = next;
    if(Object.prototype.hasOwnProperty.call(input,'captureArea'))m.captureArea=areaName_(input.captureArea);
    m.lastSyncRequest = req;
    if(m.liveSheet) liveSync_(folder,m,false);
    putDraft_(folder, m);
    bgTrackDraftAfterCommit_(m);
    return summaryDraft_(m);
  });
}

// Bulk commit per area. No concurrent writes; a stable ID is always checked before append.
// Keep incomplete rows/assets for inspection rather than deleting possibly acknowledged writes.
function bulkSaveArea_(ss, folder, m, area, entries){
  const started=Date.now(), title=inventorySheetTitle_(m.property,area);
  Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'sheet-start',entries:entries.length,area}));
  const sh=ss.getSheetByName(title)||createInventorySheet_(ss,title);
  ensureDateColumn_(sh);const cc=categoryColumn_(sh,true),last=sh.getLastRow(),ids=new Map();
  if(last>1)sh.getRange(2,5,last-1,1).getValues().forEach((r,j)=>{const id=String(r[0]);if(id)ids.set(id,ids.has(id)?-1:j+2);});
  const agent=agentName_(m.agentName),ac=agent?agentColumn_(sh,true):0;
  let existingImages=null;const pending=[],confirmed=[];
  const serial=dateSerial_(m.date);
  // Validate all rows and JPEGs before touching inventory data.
  for(const i of entries){
    const desc=clean_(i.description,500),qty=Number(i.quantity),unit=clean_(i.unit,12);
    if(entryIssues_(i).length)throw new Error('Review entry '+i.id+': '+entryIssues_(i).join('; '));
    if(ids.has(i.id)){
      const row=ids.get(i.id);if(row<2)throw new Error('PARTIAL_COMMIT: duplicate Entry ID '+i.id);
      assertCommittedRow_(sh,row,{...i,date:m.date,agentName:m.agentName},cc,existingImages||(existingImages=imageRows_(sh)));confirmed.push(i);continue;
    }
    const bytes=assetBytes_(folder,i.cropRef||i.originalRef);
    if(!bytes.length||bytes.length>1875000)throw new Error('Invalid JPEG or photo too large.');
    pending.push({i,desc,qty,unit,blob:Utilities.newBlob(bytes,'image/jpeg',i.id+'.jpg')});
  }
  if(!pending.length)return confirmed;
  const first=last+1,n=pending.length,end=last+n,max=sh.getMaxRows();
  if(end>max)sh.insertRowsAfter(max,Math.max(100,end-max));
  // Existing orphan files from an uncertain pre-write attempt are never reused blindly.
  const dest=DriveApp.getFolderById(photoFolderId_()),created=[];
  let writing=false;
  try{
    for(const p of pending){const file=dest.createFile(p.blob);created.push(file);p.fileId=file.getId();}
    const values=pending.map((p,k)=>[first+k-1,safeText_(p.desc),p.qty+' '+p.unit,'',p.i.id,p.fileId,serial]);
    const cats=pending.map(p=>[normalizeCategory_(p.i.category)]);
    writing=true; // setValues may succeed remotely even if the caller receives an exception.
    if(ac===9&&cc===8)sh.getRange(first,1,n,9).setValues(values.map((v,k)=>v.concat(cats[k],[safeText_(agent)]))).setVerticalAlignment('middle');
    else if(cc===8)sh.getRange(first,1,n,8).setValues(values.map((v,k)=>v.concat(cats[k]))).setVerticalAlignment('middle');
    else{sh.getRange(first,1,n,7).setValues(values).setVerticalAlignment('middle');sh.getRange(first,cc,n,1).setValues(cats);}
    if(ac&&!(ac===9&&cc===8))sh.getRange(first,ac,n,1).setValues(pending.map(()=>[safeText_(agent)]));
    try{
      const shades=values.map((_,k)=>Array(7).fill((first+k)%2===0?'#ffffff':'#f7f7f7'));
      sh.getRange(first,1,n,7).setBackgrounds(shades).setFontColor('#222222');sh.getRange(first,cc,n,1).setBackgrounds(shades.map(a=>[a[0]])).setFontColor('#222222');
    }catch(e){Logger.log('Bulk row branding: '+e.message);}
    try{sh.getRange(first,1,n,1).setHorizontalAlignment('center');sh.getRange(first,2,n,1).setWrap(true);
    sh.getRange(first,3,n,1).setHorizontalAlignment('center');sh.getRange(first,7,n,1).setNumberFormat('dd MMM yyyy').setHorizontalAlignment('center');sh.setRowHeights(first,n,110);}catch(e){Logger.log('Bulk layout: '+e.message);}
    const inserted=pending.map((p,k)=>sh.insertImage(p.blob,4,first+k).setWidth(Math.max(1,Math.min(160,Math.round(Number(p.i.width)||160)))).setHeight(Math.max(1,Math.min(100,Math.round(Number(p.i.height)||100)))).setAnchorCellXOffset(4).setAnchorCellYOffset(4));
    SpreadsheetApp.flush();
    // Verify new IDs, values and returned image anchors after the bulk flush.
    // Full sheet image enumeration remains on the uncertain-write reconciliation path.
    const actual=sh.getRange(first,1,n,7).getValues(),actualCats=sh.getRange(first,cc,n,1).getValues(),anchors=inserted.map(img=>{const c=img.getAnchorCell();return {col:c.getColumn(),row:c.getRow()};}),images=new Set(anchors.filter(c=>c.col===4).map(c=>c.row)),tz=ss.getSpreadsheetTimeZone();
    const actualAgents=ac?sh.getRange(first,ac,n,1).getValues():[];
    if(anchors.some((cell,k)=>cell.col!==4||cell.row!==first+k))throw new Error('PARTIAL_COMMIT: new image anchor mismatch.');
    pending.forEach((p,k)=>{if(ac&&String(actualAgents[k][0])!==agent)throw new Error('PARTIAL_COMMIT: unverified agent '+p.i.id);const v=actual[k];if(String(v[4])!==p.i.id||!v[1]||String(v[2])!==p.qty+' '+p.unit||String(v[5])!==p.fileId||normalizeSheetDate_(v[6],tz)!==m.date||!actualCats[k][0]||normalizeCategory_(actualCats[k][0])!==normalizeCategory_(p.i.category)||!images.has(first+k))throw new Error('PARTIAL_COMMIT: unverified entry '+p.i.id);});
    Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'sheet',entries:n,flushes:1,ms:Date.now()-started}));
    return confirmed.concat(pending.map(p=>p.i));
  }catch(e){
    if(!writing){created.forEach(file=>{try{file.setTrashed(true);}catch(_){} });throw e;}
    // Do not claim success or remove data after an uncertain write. A complete batch can be
    // reconciled on retry; a row missing an image stops for manual inspection.
    throw new Error('BULK_WRITE_RETRY: '+String(e.message||e));
  }
}
function commitDraftBatch(id, rev, itemIds, workerToken) {requireOwner_();
  reportReadCache_=null;
  return withDraftLock_(() => {
    bgGuard_(id,workerToken);
    if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length>COMMIT_BATCH_SIZE || new Set(itemIds).size!==itemIds.length) throw new Error('Invalid commit batch.');
    const f=draftFolder_(id,false), m=readDraft_(f);checkRevision_(m,rev);
    if (!m.property || !m.room) throw new Error('Enter property and room.');
    const batch=itemIds.map(id=>{validDraftId_(id);const i=m.items.find(x=>x.id===id);if(!i)throw new Error('Draft item not found.');return i;});
    if(batch.some(i=>entryIssues_(i).length))throw new Error('Complete Attention Center review before committing this batch.');
    if(m.liveSheet)throw new Error("Use Generate PDF for live sessions.");
    if(!m.locked){m.locked=true;putDraft_(f,m);}
    let error='';const started=Date.now(),ss=SpreadsheetApp.openById(inventorySheetId_()),groups=new Map();
    for(const i of batch){if(i.saved)continue;const a=itemArea_(m,i);if(!groups.has(a))groups.set(a,[]);groups.get(a).push(i);}
    for(const [area,entries] of groups){
      if(Date.now()-started>45000)break;
      try{
        const saved=bulkSaveArea_(ss,f,m,area,entries);
        if(saved.length){saved.forEach(i=>i.saved=true);m.sheetUrl=ss.getUrl();m.report=null;m.reportParts=[];m.reportBuild=null;m.areaExport=null;m.areaReports=[];}
      }catch(e){error=String(e.message||e);break;}
    }
    putDraft_(f,m);return {...summaryDraft_(m),error};
  });
}
function commitDraftItem(id,rev,itemId){requireOwner_();return commitDraftBatch(id,rev,[itemId]);}
// Reconciliation returns metadata only. Photos already in the browser need not be downloaded again.
function reconcileDraftState(id) {requireOwner_();
  const m=openDraftSession(id);
  return { ...summaryDraft_(m), items:m.items };
}
// Single PDF: copy-on-write Google Doc checkpoint, bounded chunks; legacy reports remain on Drive.
function reportTable_(body,rows,widths){
  const t=body.appendTable(rows);widths.forEach((w,i)=>t.setColumnWidth(i,w));t.setBorderColor('#dedede').setBorderWidth(0.75);
  for(let r=0;r<t.getNumRows();r++)for(let c=0;c<widths.length;c++){
    const cell=t.getRow(r).getCell(c);cell.setBackgroundColor(r===0?'#151515':r%2===0?'#f7f7f7':'#ffffff');
    const txt=cell.editAsText().setFontSize(10);if(r===0)txt.setBold(true).setForegroundColor('#ffffff');
  }return t;
}
// Read-only area index cached within a single accepted worker execution. Never crosses execution boundaries.
let reportReadCache_=null;
function reportRecords_(m,entries,workerToken){
  if(m.liveSheet)return entries.map(i=>({area:itemArea_(m,i),description:i.description,quantity:i.quantity+' '+i.unit,category:normalizeCategory_(i.category),fileId:i.liveFileId,entryId:i.id}));
  let shared=null;
  if(workerToken){const key=m.id+'|'+workerToken+'|'+m.property+'|'+m.date;
    if(!reportReadCache_||reportReadCache_.key!==key){const ss=SpreadsheetApp.openById(inventorySheetId_());reportReadCache_={key,ss,tz:ss.getSpreadsheetTimeZone(),areas:new Map()};}shared=reportReadCache_;}
  const ss=shared?shared.ss:SpreadsheetApp.openById(inventorySheetId_()),tz=shared?shared.tz:ss.getSpreadsheetTimeZone(),out=[],cache=shared?shared.areas:new Map();
  for(const i of entries){
    const area=itemArea_(m,i);
    if(!cache.has(area)){
      const sh=ss.getSheetByName(inventorySheetTitle_(m.property,area));
      if(!sh||sh.getLastRow()<2)throw new Error('Missing inventory sheet for '+area);
      const rows=sh.getRange(2,1,sh.getLastRow()-1,7).getValues(),cc=categoryColumn_(sh,false),cats=cc?sh.getRange(2,cc,rows.length,1).getValues():[];
      const map=new Map();rows.forEach((row,j)=>{const id=String(row[4]);if(id)map.set(id,map.has(id)?null:{row,category:normalizeCategory_(cats[j]&&cats[j][0])});});if(cache.size>=8)cache.delete(cache.keys().next().value);cache.set(area,map);
    }
    const r=cache.get(area).get(i.id);
    if(!r||!r.row[5]||normalizeSheetDate_(r.row[6],tz)!==m.date)throw new Error('Missing, duplicate or date-mismatched report entry '+i.id);
    out.push({area,description:String(r.row[1]),quantity:String(r.row[2]),category:r.category,fileId:String(r.row[5]),entryId:i.id});
  }return out;
}
function safeReportNamePart_(value,max){
  return String(value||'').replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g,'-').replace(/\s+/g,' ').trim().replace(/[. ]+$/g,'').slice(0,max).trim()||'Untitled';
}
function reportName_(m,allAreas){
  const areas=areaGroups_(m).map(g=>g[0]);
  const property=safeReportNamePart_(m.property,80);
  const label=areas.length===1?areas[0]:(allAreas===false?areas.join(' + '):'Full Inventory');
  return property+' - '+safeReportNamePart_(label,110);
}
// A friendly name is not an identity. Reuse only our own document marker.
// If creation succeeds but marking fails, preserve the unmarked file and use a new name on retry.
function reportSlot_(folder,docId,base,date){
  const marker='VISUALTORY_REPORT_DOC:'+docId;
  for(let n=0;n<1000;n++){
    const suffix=n===0?'':n===1?' - '+date:' - '+date+' ('+n+')';
    const name=base+suffix+'.pdf',files=folder.getFilesByName(name);let occupied=false,matched=null;
    while(files.hasNext()){
      const f=files.next();occupied=true;
      if(f.getDescription()===marker&&f.getMimeType()===MimeType.PDF&&f.getSize()>0){if(matched)throw new Error('Duplicate report identity; inspect Reports.');matched=f;}
    }
    if(matched||!occupied)return {name,matched,marker};
  }
  throw new Error('Too many reports with this name. Inspect Reports.');
}
function prepareReportPdf_(folder,docId,base,date){
  if(reportSlot_(folder,docId,base,date).matched)return null;
  const started=Date.now(),pdf=DriveApp.getFileById(docId).getAs(MimeType.PDF);
  if(!pdf.getBytes().length)throw new Error('Empty PDF; retry export.');
  Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'pdf-convert',ms:Date.now()-started}));return pdf;
}
function publishNamedReport_(folder,docId,base,date,prepared){
  const slot=reportSlot_(folder,docId,base,date);if(slot.matched)return slot.matched;
  // Legacy direct callers retain the old behavior. Worker supplies prepared bytes outside the lock.
  if(prepared===null)throw new Error('PDF publication changed; retry export.');
  const pdf=(prepared===undefined?prepareReportPdf_(folder,docId,base,date):prepared);
  if(!pdf)throw new Error('PDF publication changed; retry export.');
  const file=folder.createFile(pdf.setName(slot.name));file.setDescription(slot.marker);return file;
}
function selectReportAreas_(m,requested){
  const groups=areaGroups_(m),available=groups.map(g=>g[0]);
  if(!Array.isArray(requested)||!requested.length||requested.length>available.length||new Set(requested).size!==requested.length||requested.some(a=>typeof a!=='string'||!available.includes(a)))throw new Error('Invalid report area selection.');
  const areas=available.filter(a=>requested.includes(a));
  const view={...m,items:groups.filter(g=>areas.includes(g[0])).flatMap(g=>g[1])};
  return {areas,view,key:JSON.stringify(areas),all:areas.length===available.length};
}
function nextReportChunkSize_(prior){
  if(!prior||!Number.isFinite(prior.chunkMs)||prior.chunkMs<=0||!Number.isInteger(prior.chunkCount)||prior.chunkCount<1)return REPORT_PART_SIZE;
  // Keep the initial 30 entries; cautiously adapt toward 35s, cap at 60, shrink slow chunks.
  return Math.max(10,Math.min(60,Math.floor(prior.chunkCount*35000/Math.max(1000,prior.chunkMs)),prior.chunkCount*2));
}
// Item-only reports are bounded by adaptive entry count, not source-photo count.
function reportChunkEntries_(ordered,offset,prior){
  return ordered.slice(offset,offset+nextReportChunkSize_(prior));
}
// Legacy master-image helpers retained for compatibility with old clients only.
// Current primary and area reports do not call these helpers.
function masterPhotoGroups_(m){
  const ordered=areaGroups_(m).flatMap(g=>g[1]),groups=new Map();
  ordered.forEach((i,n)=>{
    const ref=String(i.originalRef||'');
    if(!/^[a-f0-9-]{36}-original\.jpg$/i.test(ref))throw new Error('MASTER_PHOTO_MISSING: entry '+i.id+' has no valid source photo.');
    if(!groups.has(ref))groups.set(ref,{ref,index:groups.size+1,areas:[],entries:[]});
    const g=groups.get(ref),area=itemArea_(m,i);if(!g.areas.includes(area))g.areas.push(area);
    g.entries.push({number:n+1,id:i.id,description:i.description||'',quantity:i.quantity||'',unit:i.unit||''});
  });
  return [...groups.values()];
}
function masterChunk_(m,offset,entries){
  const groups=masterPhotoGroups_(m),seen=new Set(areaGroups_(m).flatMap(g=>g[1]).slice(0,offset).map(i=>i.originalRef));
  const refs=new Set(entries.map(i=>i.originalRef));return groups.filter(g=>refs.has(g.ref)&&!seen.has(g.ref));
}
function masterLabel_(g){return 'M'+String(g.index).padStart(3,'0');}
function masterSheetTitle_(m){return 'Master Photos - '+safeReportNamePart_(m.property,44).replace(/[\[\]]/g,'-')+' - '+validDraftId_(m.id);}
function masterSheetHeaders_(){return ['Master photo','Area(s)','Full report entry references','Full source photo','Source asset'];}
function masterFit_(w,h,maxW,maxH){
  if(!(w>0&&h>0))throw new Error('Invalid master photo dimensions.');
  const scale=Math.min(1,maxW/w,maxH/h);return [Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale))];
}
// Separate gallery tab leaves existing inventory columns, crops and IDs untouched.
// Deterministic row + source ref allows safe continuation after partial writes.
function ensureMasterGallery_(m,assets){
  if(!assets.length)return;
  const started=Date.now(),ss=m.projectSheet?SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('VISUALTORY_PROJECT_BOOK_'+m.id)):SpreadsheetApp.openById(inventorySheetId_()),title=masterSheetTitle_(m),headers=masterSheetHeaders_();
  let sh=ss.getSheetByName(title);if(!sh)sh=ss.insertSheet(title);
  const actual=sh.getRange(1,1,1,5).getValues()[0];
  if(actual.every(x=>x==='')&&sh.getLastRow()===0){sh.getRange(1,1,1,5).setValues([headers]).setBackground('#151515').setFontColor('#ffffff').setFontWeight('bold');}
  else if(!headers.every((h,i)=>actual[i]===h))throw new Error('MASTER_GALLERY_CONFLICT: unexpected gallery header.');
  const max=sh.getMaxRows(),last=Math.max(...assets.map(a=>a.group.index+1));if(last>max)sh.insertRowsAfter(max,last-max);
  const end=Math.max(sh.getLastRow(),last),rows=sh.getRange(2,1,end-1,5).getValues(),keys=new Map(),images=new Map();
  rows.forEach((r,n)=>{const k=String(r[4]||'');if(k){if(keys.has(k))throw new Error('MASTER_GALLERY_CONFLICT: duplicate source asset.');keys.set(k,n+2);}});
  sh.getImages().forEach(img=>{const cell=img.getAnchorCell();if(cell.getColumn()===4&&cell.getRow()>1){const row=cell.getRow();if(images.has(row))throw new Error('MASTER_GALLERY_CONFLICT: duplicate source image.');images.set(row,img);}});
  const pending=[];
  assets.forEach(a=>{
    const g=a.group,row=g.index+1,existing=rows[row-2],key=String(existing[4]||'');
    if((key&&key!==g.ref)||(keys.has(g.ref)&&keys.get(g.ref)!==row)||(!key&&(existing.some(v=>v!=='')||images.has(row))))throw new Error('MASTER_GALLERY_CONFLICT: source row changed.');
    const label=masterLabel_(g),refs=g.entries.map(e=>'#'+e.number+' '+e.description+' ('+e.quantity+' '+e.unit+')').join(' | ').slice(0,30000);
    const values=[label,safeText_(g.areas.join(' + ')),safeText_(refs),'',g.ref];
    // If a previous execution stopped after inserting an image, repair its geometry on retry.
    const img=images.get(row);if(key&&img){const tagged=img.getAltTextTitle();if(tagged&&tagged!==g.ref)throw new Error('MASTER_GALLERY_CONFLICT: unexpected image identity.');if(tagged===g.ref&&existing[0]===label&&existing[1]===g.areas.join(' + ')&&existing[2]===refs){const [w,h]=masterFit_(img.getInherentWidth(),img.getInherentHeight(),420,270);if(img.getWidth()===w&&img.getHeight()===h)return;}}
    pending.push({row,values,img,blob:a.blob,ref:g.ref});
  });
  if(!pending.length)return;
  // Bulk metadata writes for contiguous runs; image insertions are necessarily per image.
  pending.sort((a,b)=>a.row-b.row);
  for(let n=0;n<pending.length;){let end=n+1;while(end<pending.length&&pending[end].row===pending[end-1].row+1)end++;
    const run=pending.slice(n,end);sh.getRange(run[0].row,1,run.length,5).setValues(run.map(a=>a.values)).setVerticalAlignment('middle');sh.getRange(run[0].row,2,run.length,2).setWrap(true);sh.setRowHeights(run[0].row,run.length,280);n=end;
  }
  sh.setFrozenRows(1);sh.setColumnWidth(1,100);sh.setColumnWidth(2,180);sh.setColumnWidth(3,420);sh.setColumnWidth(4,440);sh.hideColumns(5);
  pending.forEach(a=>{let img;try{img=a.img||sh.insertImage(a.blob,4,a.row);}catch(e){throw new Error('MASTER_GALLERY_IMAGE: '+a.ref+' - '+String(e.message||e));}const [w,h]=masterFit_(img.getInherentWidth(),img.getInherentHeight(),420,270);img.setWidth(w).setHeight(h).setAnchorCellXOffset(6).setAnchorCellYOffset(5).setAltTextTitle(a.ref);});
  SpreadsheetApp.flush();
  const verified=sh.getRange(2,5,end-1,1).getValues(),anchors=new Map();sh.getImages().forEach(i=>{const c=i.getAnchorCell();if(c.getColumn()===4){const row=c.getRow();if(anchors.has(row))throw new Error('MASTER_GALLERY_CONFLICT: duplicate image anchor.');anchors.set(row,i.getAltTextTitle());}});
  pending.forEach(a=>{if(verified[a.row-2][0]!==a.ref||anchors.get(a.row)!==a.ref)throw new Error('MASTER_GALLERY_RETRY: source photo not verified.');});
  Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'master-gallery',photos:pending.length,ms:Date.now()-started}));
}
// Sheets rejects over-grid images above its blob/pixel limits before display resizing.
// Keep original assets immutable. Report derivatives are private, session-local full frames.
const REPORT_IMAGE_MAX_BYTES_=480000, REPORT_IMAGE_MAX_PIXELS_=900000, REPORT_IMAGE_MAX_EDGE_=1200;
function jpegDimensions_(bytes){
  const b=i=>bytes[i]&255, word=i=>(b(i)<<8)|b(i+1);
  if(bytes.length<4||b(0)!==255||b(1)!==216)throw new Error('Invalid JPEG header.');
  let p=2;
  while(p<bytes.length){
    if(b(p++)!==255)break;
    while(p<bytes.length&&b(p)===255)p++;
    if(p>=bytes.length)break;
    const marker=b(p++);
    if(marker===217||marker===218)break;
    if(marker===1||(marker>=208&&marker<=215))continue;
    if(p+2>bytes.length)break;
    const len=word(p);if(len<2||p+len>bytes.length)break;
    if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)){
      if(len<8)break;
      const h=word(p+3),w=word(p+5);if(w&&h)return {w,h};break;
    }
    p+=len;
  }
  throw new Error('JPEG dimensions unavailable.');
}
function reportImageSafe_(bytes,d){return bytes.length>0&&bytes.length<=REPORT_IMAGE_MAX_BYTES_&&d.w*d.h<=REPORT_IMAGE_MAX_PIXELS_&&Math.max(d.w,d.h)<=REPORT_IMAGE_MAX_EDGE_;}
function reportDerivativeName_(ref){if(!/^[a-f0-9-]{36}-original\.jpg$/i.test(ref))throw new Error('Invalid master photo reference.');return ref.replace(/\.jpg$/,'-report-v2.jpg');}
function reportSource_(folder,ref){
  reportDerivativeName_(ref);
  const file=namedFile_(folder,ref);if(!file||file.isTrashed()||file.getSize()<=0)throw new Error('MASTER_PHOTO_MISSING: '+ref);
  const blob=file.getBlob(),bytes=blob.getBytes();let dimensions;
  try{dimensions=jpegDimensions_(bytes);}catch(e){throw new Error('REPORT_IMAGE_INVALID: '+ref+' - '+e.message);}
  return {blob,bytes,dimensions};
}
function validateReportDerivative_(bytes,source,ref){
  const d=jpegDimensions_(bytes),s=source.dimensions;
  // Allow rounding by one pixel per axis, but reject crops, stretching and upscaling.
  if(!reportImageSafe_(bytes,d)||d.w>s.w||d.h>s.h||Math.abs(d.w*s.h-d.h*s.w)>s.w+s.h)throw new Error('REPORT_IMAGE_INVALID: unsafe dimensions or aspect ratio for '+ref);
  return d;
}
// A damaged derivative is not an original. Ignore invalid sidecars and allow repair.
// Iterate duplicate names: an interrupted write must not permanently poison the cache.
function cachedReportImage_(folder,ref,src){
  const current=reportDerivativeName_(ref),legacy=current.replace(/-report-v2\.jpg$/,'-report-v1.jpg');
  for(const name of [current,legacy]){
    const files=folder.getFilesByName(name);
    while(files.hasNext()){
      const f=files.next();if(f.isTrashed()||f.getSize()<=0||f.getSize()>REPORT_IMAGE_MAX_BYTES_)continue;
      const blob=f.getBlob();
      try{validateReportDerivative_(blob.getBytes(),src,ref);return blob;}
      catch(e){Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'report-cache-invalid',ref,error:String(e.message||e)}));}
    }
  }
  return null;
}
function reportImageBlob_(folder,ref,source){
  const src=source||reportSource_(folder,ref);
  if(reportImageSafe_(src.bytes,src.dimensions))return src.blob;
  return cachedReportImage_(folder,ref,src);
}
function reportImageSnapshot_(id,rev){return withDraftLock_(()=>{bgGuard_(id);const folder=draftFolder_(id,false),m=readDraft_(folder);checkRevision_(m,rev);return {folder,refs:masterPhotoGroups_(m).map(g=>g.ref)};});}
// Read at most three source frames per RPC; return pixels only for missing derivatives.
function getReportImagePreflight(id,rev,offset){requireOwner_();
  const snap=reportImageSnapshot_(id,rev);
  if(!Number.isInteger(offset)||offset<0||offset>snap.refs.length)throw new Error('Invalid report image offset.');
  const refs=snap.refs.slice(offset,offset+3),missing=[];
  for(const ref of refs){const src=reportSource_(snap.folder,ref);if(!reportImageBlob_(snap.folder,ref,src))missing.push({ref,data:'data:image/jpeg;base64,'+Utilities.base64Encode(src.bytes)});}
  return {offset,next:offset+refs.length,total:snap.refs.length,missing};
}
function saveReportImageBatch(id,rev,assets){requireOwner_();
  if(!Array.isArray(assets)||!assets.length||assets.length>3||new Set(assets.map(a=>a.ref)).size!==assets.length)throw new Error('Invalid report image batch.');
  const snap=reportImageSnapshot_(id,rev),allowed=new Set(snap.refs),prepared=[];
  for(const a of assets){if(!allowed.has(a.ref))throw new Error('Unknown report source asset.');const src=reportSource_(snap.folder,a.ref),bytes=decodePhoto_(a.data);validateReportDerivative_(bytes,src,a.ref);prepared.push({ref:a.ref,bytes,src});}
  return withDraftLock_(()=>{bgGuard_(id);checkRevision_(readDraft_(snap.folder),rev);
    for(const a of prepared){if(reportImageBlob_(snap.folder,a.ref,a.src))continue;const name=reportDerivativeName_(a.ref);const file=snap.folder.createFile(Utilities.newBlob(a.bytes,'image/jpeg',name));try{validateReportDerivative_(file.getBlob().getBytes(),a.src,a.ref);}catch(e){throw new Error('REPORT_IMAGE_PREP_REQUIRED: '+a.ref+' - derivative not verified.');}}
    return {saved:prepared.length};
  });
}

function loadMasterChunk_(m,offset,entries,fullManifest,workerToken){
  const selected=masterChunk_(m,offset,entries);if(!selected.length)return [];
  const full=fullManifest||m,all=new Map(masterPhotoGroups_(full).map(g=>[g.ref,g])),folder=draftFolder_(full.id,false);
  const assets=selected.map(g=>{const blob=reportImageBlob_(folder,g.ref);if(!blob)throw new Error('REPORT_IMAGE_PREP_REQUIRED: '+g.ref+' - reopen the updated app and select Create PDF Report.');return {group:all.get(g.ref),scoped:g,blob};});
  withDraftLock_(()=>{bgGuard_(full.id,workerToken);checkRevision_(readDraft_(draftFolder_(full.id,false)),full.rev);ensureMasterGallery_(full,assets);});return assets;
}
function appendMasterPhotos_(body,assets){
  if(!assets.length)return;
  visualtoryReportHeading_(body,'MASTER PHOTOS - FULL SOURCE FRAMES',13);
  assets.forEach(a=>{
    const g=a.scoped;body.appendParagraph(masterLabel_(a.group)+' | '+g.areas.join(' + ')+' | Inventory entries '+g.entries.map(e=>'#'+e.number).join(', ')).editAsText().setBold(true).setFontSize(10);
    try{const img=body.appendParagraph('').appendInlineImage(a.blob),[w,h]=masterFit_(img.getWidth(),img.getHeight(),480,300);img.setWidth(w).setHeight(h);}catch(e){throw new Error('MASTER_PDF_IMAGE: '+g.ref+' - '+String(e.message||e));}
  });
}
function buildReportDocChunk_(m,offset,entries,fullManifest,workerToken,disablePrepared){
  Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'pdf-chunk-start',offset,entries:entries.length}));
  let docId='';
  try{
    const name=reportName_(m)+' - temporary report';
    let doc;
    if(offset){const copy=DriveApp.getFileById(m.reportBuild.docId).makeCopy(name);docId=copy.getId();doc=DocumentApp.openById(docId);}
    else{doc=DocumentApp.create(name);docId=doc.getId();}
    const body=doc.getBody();
    if(!offset){
      body.setPageWidth(595.28).setPageHeight(841.89).setMarginTop(36).setMarginBottom(36).setMarginLeft(36).setMarginRight(36);
      appendVisualtoryReportBrand_(body);visualtoryReportHeading_(body,'PROPERTY INVENTORY REPORT',18);
      body.appendParagraph('Property: '+m.property+' | Inventory date: '+m.date).editAsText().setFontSize(11);
      body.appendParagraph('Agent: '+(agentName_(m.agentName)||'Not recorded')).editAsText().setFontSize(11);
      const groups=areaGroups_(m);body.appendParagraph('Report area: '+(groups.length===1?groups[0][0]:groups.map(g=>g[0]).join(' + '))).editAsText().setFontSize(10);body.appendParagraph('Areas: '+groups.length+' | Inventory entries: '+m.items.length).editAsText().setFontSize(10);
      visualtoryReportHeading_(body,'AREA SUMMARY',12);
      reportTable_(body,[['Area','Entries'],...groups.map(([a,es])=>[a,String(es.length)])],[390,115]);
    }
    const records=reportRecords_(m,entries,workerToken);
    let pos=0;
    while(pos<records.length){
      const area=records[pos].area;let end=pos+1;while(end<records.length&&records[end].area===area)end++;
      const section=records.slice(pos,end);
      visualtoryReportHeading_(body,area.toUpperCase()+' - '+areaGroups_(m).find(g=>g[0]===area)[1].length+' entries'+(offset&&itemArea_(m,areaGroups_(m).flatMap(g=>g[1])[offset-1])===area&&pos===0?' (continued)':''),13);
      // Reuse only complete, content-matched prepared segments. Legacy/partial chunks fall back.
      let local=0;
      while(local<section.length){
        const remaining=section.slice(local), segmentEntries=entries.slice(pos+local,end);
        const candidate=!m.liveSheet&&m.captureArea&&!disablePrepared?pipelineCachedCandidate_(m,segmentEntries):null;
        const n=candidate?candidate.entries.length:remaining.length;
        const part=remaining.slice(0,n);
        const first=offset+pos+local+1;
        if(!candidate||!appendPreparedTable_(body,m,candidate,part,first)){
          const table=reportTable_(body,[['No','Category','Description','Quantity','Photo'],...part.map((r,j)=>[String(first+j),r.category,r.description,r.quantity,''])],[30,90,190,70,125]);
          part.forEach((r,j)=>{try{const img=table.getRow(j+1).getCell(4).getChild(0).asParagraph().appendInlineImage(DriveApp.getFileById(r.fileId).getBlob());fitReportCrop_(img);}catch(e){throw new Error('ITEM_PDF_IMAGE: '+(r.entryId||('entry #'+(first+j)))+' - '+String(e.message||e));}});
        }
        local+=n;
      }
      pos=end;
    }
    doc.saveAndClose();return docId;
  }catch(e){if(docId)try{DriveApp.getFileById(docId).setTrashed(true);}catch(_){}if(!disablePrepared&&/PREP_APPEND_RETRY/.test(String(e.message||e)))return buildReportDocChunk_(m,offset,entries,fullManifest,workerToken,true);throw e;}
}
function createDraftReport(id,rev,workerToken){requireOwner_();
  const snap=withDraftLock_(()=>{bgGuard_(id,workerToken);const f=draftFolder_(id,false),m=readDraft_(f);checkRevision_(m,rev);if(!m.items.length||m.items.some(i=>!i.saved))throw new Error('Save all items before making a report.');return m;});
  if(snap.report&&snap.report.version===REPORT_FORMAT_VERSION&&snap.report.masterPhotos===MASTER_PHOTO_FORMAT)return {...summaryDraft_(snap),reportDone:true};
  const ordered=areaGroups_(snap).flatMap(g=>g[1]);const previous=snap.reportBuild,prior=previous&&previous.masterPhotos===MASTER_PHOTO_FORMAT?previous:null;const offset=prior?prior.offset:0;
  if(!Number.isInteger(offset)||offset<0||offset>ordered.length||(offset&&!prior.docId))throw new Error('Invalid report checkpoint.');
  // Publish a new document pointer only after the copy has been saved.
  if(offset<ordered.length){
    const entries=pipelineReportChunk_(snap,ordered,offset,prior),started=Date.now(),docId=buildReportDocChunk_(snap,offset,entries,snap,workerToken),chunkMs=Math.max(1,Date.now()-started);
    Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'pdf-chunk',entries:entries.length,offset,ms:chunkMs}));
    const result=withDraftLock_(()=>{bgGuard_(id,workerToken);const f=draftFolder_(id,false),m=readDraft_(f);checkRevision_(m,rev);m.reportBuild={docId,offset:offset+entries.length,chunkMs,chunkCount:entries.length,masterPhotos:MASTER_PHOTO_FORMAT};m.reportParts=[];putDraft_(f,m);return {...summaryDraft_(m),reportDone:false};});
    if(prior&&prior.docId!==docId)try{DriveApp.getFileById(prior.docId).setTrashed(true);}catch(e){Logger.log('Temporary report cleanup: '+e.message);}
  return result;
  }
  // Resolve the Reports folder before taking the draft lock (both use the script lock).
  const folder=snap.projectAssets?projectChild_(projectAssetRoot_(snap),"PDF Reports"):reportsFolder_();
  const prepared=prepareReportPdf_(folder,prior.docId,reportName_(snap),snap.date);
  const result=withDraftLock_(()=>{
    bgGuard_(id,workerToken);const f=draftFolder_(id,false),m=readDraft_(f);checkRevision_(m,rev);
    const file=publishNamedReport_(folder,prior.docId,reportName_(snap),snap.date,prepared);
    m.report={url:file.getUrl(),name:file.getName(),fileId:file.getId(),count:ordered.length,version:REPORT_FORMAT_VERSION,naming:"area-v1",masterPhotos:MASTER_PHOTO_FORMAT};m.reportParts=[];m.reportBuild=null;putDraft_(f,m);return {...summaryDraft_(m),reportDone:true};
  });
  try{DriveApp.getFileById(prior.docId).setTrashed(true);}catch(e){Logger.log('Temporary report cleanup: '+e.message);}
  return result;
}
// Additional reports never commit items or replace the primary PDF. One resumable build per session.
function createAreaReport(id,rev,requested,workerToken){requireOwner_();
  const snap=withDraftLock_(()=>{bgGuard_(id,workerToken);const m=readDraft_(draftFolder_(id,false));checkRevision_(m,rev);if(!m.report||!m.items.length||m.items.some(i=>!i.saved)||Number(m.report.count)!==m.items.length)throw new Error('Finalize inventory before exporting areas.');return m;});
  const selection=selectReportAreas_(snap,requested),view=selection.view;
  const cached=(snap.areaReports||[]).find(r=>r.key===selection.key&&r.masterPhotos===MASTER_PHOTO_FORMAT);
  if(cached){try{const f=DriveApp.getFileById(cached.fileId);if(!f.isTrashed()&&f.getMimeType()===MimeType.PDF&&f.getSize()>0)return {...summaryDraft_(snap),areaReportDone:true,areaReport:cached};}catch(e){Logger.log('Area report lookup: '+e.message);}}
  // Reuse the existing primary PDF only if its friendly name and scope match.
  const base=reportName_(view,selection.all);
  if(selection.all&&snap.report.masterPhotos===MASTER_PHOTO_FORMAT&&snap.report.fileId&&(snap.report.naming==='area-v1'||snap.report.name===base+'.pdf')){try{const f=DriveApp.getFileById(snap.report.fileId);if(!f.isTrashed()&&f.getSize()>0&&f.getMimeType()===MimeType.PDF)return {...summaryDraft_(snap),areaReportDone:true,areaReport:{...snap.report,key:selection.key,areas:selection.areas}};}catch(e){Logger.log('Primary report lookup: '+e.message);}}
  const previous=snap.areaExport,prior=previous&&previous.key===selection.key&&previous.masterPhotos===MASTER_PHOTO_FORMAT?previous:null;
  const ordered=view.items,offset=prior?prior.offset:0;
  if(!Number.isInteger(offset)||offset<0||offset>ordered.length||(offset&&!prior.docId))throw new Error('Invalid area report checkpoint.');
  if(offset<ordered.length){
    const entries=pipelineReportChunk_(view,ordered,offset,prior),started=Date.now();
    const docId=buildReportDocChunk_({...view,reportBuild:prior},offset,entries,snap,workerToken),chunkMs=Math.max(1,Date.now()-started);
    Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'area-pdf-chunk',entries:entries.length,offset,ms:chunkMs}));
    let result;
    try{result=withDraftLock_(()=>{bgGuard_(id,workerToken);const f=draftFolder_(id,false),m=readDraft_(f);checkRevision_(m,rev);m.areaExport={key:selection.key,docId,offset:offset+entries.length,chunkMs,chunkCount:entries.length,masterPhotos:MASTER_PHOTO_FORMAT};putDraft_(f,m);return {...summaryDraft_(m),areaReportDone:false,areaReportProgress:offset+entries.length};});}
    catch(e){/* Do not trash a document that may already be checkpointed. */throw e;}
    if(prior&&prior.docId!==docId)try{DriveApp.getFileById(prior.docId).setTrashed(true);}catch(e){Logger.log('Area report cleanup: '+e.message);}
  return result;
  }
  const folder=snap.projectAssets?projectChild_(projectAssetRoot_(snap),"PDF Reports"):reportsFolder_();
  const prepared=prepareReportPdf_(folder,prior.docId,base,snap.date);
  const result=withDraftLock_(()=>{
    bgGuard_(id,workerToken);const f=draftFolder_(id,false),m=readDraft_(f);checkRevision_(m,rev);
    const file=publishNamedReport_(folder,prior.docId,base,snap.date,prepared);
    const report={key:selection.key,areas:selection.areas,url:file.getUrl(),name:file.getName(),fileId:file.getId(),count:ordered.length,version:REPORT_FORMAT_VERSION,masterPhotos:MASTER_PHOTO_FORMAT};
    m.areaReports=[...(m.areaReports||[]).filter(r=>r.key!==selection.key),report].slice(-50);m.areaExport=null;putDraft_(f,m);
    return {...summaryDraft_(m),areaReportDone:true,areaReport:report};
  });
  try{DriveApp.getFileById(prior.docId).setTrashed(true);}catch(e){Logger.log('Area report cleanup: '+e.message);}
  return result;
}
// Read-only inventory of manifests. Does not modify sessions or Sheets.
function auditVisualtorySessionManifests() {requireOwner_();
  const folders=draftRoot_().getFolders(), out=[];
  while(folders.hasNext()) {
    const f=folders.next();if(!/^[a-f0-9-]{36}$/i.test(f.getName()))continue;
    try {const m=readDraft_(f);out.push(m?{id:m.id,rev:m.rev,count:m.items.length,saved:m.items.filter(i=>i.saved).length}:{id:f.getName(),error:'Missing manifest'});}
    catch(e){out.push({id:f.getName(),error:String(e.message||e)});}
  }
  return out;
}

function testReportAccess() {requireOwner_();
  let id;
  try {
    const doc = DocumentApp.create('Visualtory temporary PDF permission test');
    id = doc.getId();
    const body = doc.getBody();
    body.setPageWidth(595.28).setPageHeight(841.89).setMarginTop(36).setMarginBottom(36).setMarginLeft(36).setMarginRight(36);
    appendVisualtoryReportBrand_(body);
    visualtoryReportHeading_(body,'Visualtory PDF test',18);
    const table = body.appendTable([['No','Category','Description','Quantity','Photo'],['1','Furniture','Test item','1 unit','']]);
    [30,90,190,70,125].forEach((w,i)=>table.setColumnWidth(i,w));
    table.setBorderColor('#dedede').setBorderWidth(0.75);
    const cell=table.getRow(0).getCell(0);cell.setBackgroundColor('#151515');cell.editAsText().setBold(true).setForegroundColor('#ffffff').setFontSize(10);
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

// RC12 durable queue. Owner-only deployment. Trigger runs saved HEAD code.
const BG_PREFIX_='VISUALTORY_BG_';
function bgProps_(){return PropertiesService.getScriptProperties();}
function bgJobKey_(id){return BG_PREFIX_+'REPORT_'+validDraftId_(id);}
function bgAiKey_(id){return BG_PREFIX_+'AI_'+validDraftId_(id);}
function bgJob_(id){const s=bgProps_().getProperty(bgJobKey_(id));return s?JSON.parse(s):null;}
function bgActive_(j){return !!j&&j.state==='queued';}
function bgWriteJob_(j){const s=JSON.stringify(j);if(s.length>8000)throw new Error('Background plan too large. Select fewer areas.');bgProps_().setProperty(bgJobKey_(j.sessionId),s);}
function bgGuard_(id,token){const j=bgJob_(id);if(bgActive_(j)&&j.token!==token)throw new Error('BACKGROUND_ACTIVE: wait for cloud report job.');}
function bgTrackDraft_(m){
  const p=bgProps_();
  if(m.items.length)p.setProperty(BG_PREFIX_+'RECENT',m.id);
  if(m.items.some(i=>!i.saved&&i.state==='queued'))p.setProperty(bgAiKey_(m.id),'1');
  else p.deleteProperty(bgAiKey_(m.id));
  if(m.captureArea&&!m.liveSheet)try{trackPipeline_(m);}catch(e){Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'prep-register-error',error:String(e.message||e).slice(0,300)}));}
}
function bgTrackDraftAfterCommit_(m){try{bgTrackDraft_(m);}catch(e){throw new Error('BACKGROUND_REGISTRATION_RETRY: checkpoint committed; retry the identical save request. ' + e.message);}}
// Run once in Apps Script editor as the same owner who deploys the app.
function installVisualtoryBackgroundWorker() {
  requireReady_();
  return withDraftLock_(ensureBackgroundWorker_);
}

function ensureBackgroundWorker_() {
  const triggers=ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='visualtoryTrigger_');
  if(!triggers.length)ScriptApp.newTrigger('visualtoryTrigger_').timeBased().everyMinutes(1).create();
  for(let i=1;i<triggers.length;i++)ScriptApp.deleteTrigger(triggers[i]);
  const result={version:BUILD_VERSION,installed:ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==='visualtoryTrigger_')};
  if (!result.installed) throw new Error('The background worker could not be installed. Retry setup.');
  return result;
}
function bgWorkerInstalled_(){return ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==='visualtoryTrigger_');}
function bgRecentSession(){requireOwner_();return bgProps_().getProperty(BG_PREFIX_+'RECENT')||'';}
function bgClearRecent(id){requireOwner_();return withDraftLock_(()=>{const p=bgProps_();if(bgActive_(bgJob_(id)))throw new Error('Background job still running.');if(p.getProperty(BG_PREFIX_+'RECENT')===id)p.deleteProperty(BG_PREFIX_+'RECENT');return true;});}
function bgReportSignature_(m){const parts=[m.property,m.room,m.date,m.items.map(i=>[i.id,i.area,i.description,i.category,i.quantity,i.unit,i.originalRef,i.cropRef,i.cropVersion,i.state,i.review,i.reason,i.width,i.height])];if(agentName_(m.agentName))parts.push(agentName_(m.agentName));return JSON.stringify(parts);}
function bgDigest_(m){return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bgReportSignature_(m),Utilities.Charset.UTF_8));}
function bgReportPlan_(m,plan){
  const areas=areaGroups_(m).map(g=>g[0]);
  if(!Array.isArray(plan)||!plan.length||plan.length>25)throw new Error('Select 1 to 25 reports per batch.');
  const out=plan.map(group=>selectReportAreas_(m,group).areas.map(a=>areas.indexOf(a)));
  if(new Set(out.map(x=>JSON.stringify(x))).size!==out.length)throw new Error('Duplicate report selection.');return out;
}
function bgEnqueueReport(id,rev,token,kind,plan){requireOwner_();
  validDraftId_(token);
  if (kind !== 'finalize' && kind !== 'areas') throw new Error('Invalid job type.');
  return withDraftLock_(()=>{
    if(!bgWorkerInstalled_())throw new Error('Background worker not installed. Run installVisualtoryBackgroundWorker in Apps Script.');
    const folder = draftFolder_(id, false);
    const old = bgJob_(id), m = readDraft_(folder);
    if(old&&old.token===token){if(old.kind!==kind||old.requestRev!==rev||(kind==='areas'&&JSON.stringify(old.plan)!==JSON.stringify(bgReportPlan_(m,plan))))throw new Error('SESSION_CONFLICT: report request token reused with different parameters.');bgProps_().setProperty(BG_PREFIX_+'RECENT',id);return bgStatusUnlocked_(m,old);}
    if(bgActive_(old))throw new Error('BACKGROUND_ACTIVE: report already queued.');
    const staged = kind === 'finalize' && m?.finalizeRequest?.token === token
      && m.finalizeRequest.rev === rev && m.rev === rev + 1;
    if (!staged) checkRevision_(m, rev);
    if(!m.property||!m.room||!m.items.length||m.items.some(i=>entryIssues_(i).length))throw new Error('Complete Attention Center review before finalization.');
    dateSerial_(m.date);
    if (m.liveSheet && kind === 'finalize' && !staged) {
      liveSync_(folder, m, true);
      if(m.items.some(i=>entryIssues_(i).length))throw new Error('Review sheet corrections before export.');
      m.items.forEach(i=>i.saved=true);m.locked=true;m.report=null;m.reportBuild=null;m.reportParts=[];m.areaReports=[];m.areaExport=null;
      m.finalizeRequest = {token, rev};
      putDraft_(folder, m);
    }
    if(kind==='areas'&&(!m.report||m.items.some(i=>!i.saved)))throw new Error('Finalize before exporting areas.');
    const j={sessionId:id,token,kind,requestRev:rev,plan:kind==='areas'?bgReportPlan_(m,plan):[],index:0,state:'queued',digest:bgDigest_(m),attempts:0,next:0,started:Date.now(),updated:Date.now(),error:''};
    bgProps_().setProperty(BG_PREFIX_+'RECENT',id);
    bgWriteJob_(j);
    return bgStatusUnlocked_(m,j);
  });
}
function bgProgress_(m,j){
  if(!j)return null;
  if(j.kind==='finalize'){
    const total=m.items.length,saved=m.items.filter(i=>i.saved).length;
    const published=!!(m.report&&m.report.url&&Number(m.report.count)===total&&saved===total&&(j.state==='done'||m.report.masterPhotos===MASTER_PHOTO_FORMAT));
    const rendered=published?total:Math.min(total,Math.max(0,Number(m.reportBuild&&m.reportBuild.masterPhotos===MASTER_PHOTO_FORMAT&&m.reportBuild.offset)||0));
    return {completed:saved+rendered+(published?1:0),total:2*total+1,saved,entries:total,rendered,stage:saved<total?'Saving inventory to spreadsheet':published?'Report saved to Drive':rendered<total?'Building item PDF':'Publishing PDF to Drive'};
  }
  const groups=areaGroups_(m),sizes=j.plan.map(group=>group.reduce((sum,n)=>sum+groups[n][1].length,0));
  const total=sizes.reduce((a,b)=>a+b+1,0);let completed=sizes.slice(0,j.index).reduce((a,b)=>a+b+1,0);
  if(j.index<sizes.length){const key=JSON.stringify(j.plan[j.index].map(n=>groups[n][0]));if(m.areaExport&&m.areaExport.masterPhotos===MASTER_PHOTO_FORMAT&&m.areaExport.key===key)completed+=Math.min(sizes[j.index],Number(m.areaExport.offset)||0);}
  return {completed,total,stage:j.index>=sizes.length?'Reports saved to Drive':'Exporting selected areas',reports:j.index,reportTotal:sizes.length};
}
function bgStatusUnlocked_(m,j){
  if(!m)throw new Error('CHECKPOINT_INVALID: missing report session.');
  const matches=!j||j.digest===bgDigest_(m),results=[];
  if(matches&&j&&j.kind==='areas'){
    const areas=areaGroups_(m).map(g=>g[0]);
    for(const group of j.plan.slice(0,j.index)){
      const selected=group.map(n=>areas[n]),key=JSON.stringify(selected);
      const r=(m.areaReports||[]).find(r=>r.key===key)||(selected.length===areas.length&&m.report?{...m.report,key,areas:selected}:null);
      if(r)results.push(r);
    }
  }
  return {job:j?{token:j.token,kind:j.kind,state:j.state,index:j.index,total:j.plan.length,error:j.error,attempts:j.attempts||0,next:j.next||0,updated:j.updated,started:j.started||null,progress:matches?bgProgress_(m,j):null}:null,summary:summaryDraft_(m),results,matches};
}
function bgReportStatus(id){requireOwner_();
  const f=draftFolder_(id,false);
  for(let attempt=0;attempt<3;attempt++){
    const before=bgJob_(id);let m;
    try{m=readDraft_(f);}catch(e){if(attempt===2)throw e;continue;}
    const after=bgJob_(id);
    if(JSON.stringify(before)===JSON.stringify(after))return bgStatusUnlocked_(m,after);
  }
  throw new Error('STATUS_BUSY: cloud checkpoint changing; retry status.');
}
function bgAiTransient_(error){return /Gemini HTTP (?:429|500|502|503|504)\b|networkerror|failed to fetch|connection failure|timed? out|timeout|kegagalan sambungan|invalid scene JSON|unexpected format|missing location classification|missing or invalid visibility classification|incomplete item response|Gemini returned empty text|Invalid Gemini response/i.test(String(error||''));}
function bgAiRetryFile_(f,i){return namedFile_(f,'retry-'+bgAiFileName_(i));}
function bgAiRetry_(f,i){const file=bgAiRetryFile_(f,i);return file?JSON.parse(file.getBlob().getDataAsString()):{attempts:0,next:0,error:''};}
function bgAiDelay_(attempt,error){return Math.max(/HTTP 429/.test(error)?60000:0,[5000,15000,30000,60000,300000][Math.min(4,attempt-1)]);}
function bgAiWriteRetry_(f,i,error){const old=bgAiRetry_(f,i),attempts=old.attempts+1;const value={attempts,next:Date.now()+bgAiDelay_(attempts,error),error};const file=bgAiRetryFile_(f,i);if(file)file.setContent(JSON.stringify(value));else f.createFile('retry-'+bgAiFileName_(i),JSON.stringify(value),MimeType.PLAIN_TEXT);return value;}
function bgAiArea_(i){return i.aiArea||i.area;}
function bgAiFileName_(i){return 'ai-'+validDraftId_(i.id)+'-'+validDraftId_(i.aiToken||i.id)+'.json';}
function bgAiResult_(f,i){const file=namedFile_(f,bgAiFileName_(i));if(!file)return null;const text=file.getBlob().getDataAsString();try{const result=JSON.parse(text);if(result.itemId!==i.id||result.token!==(i.aiToken||i.id)||result.area!==bgAiArea_(i)||result.originalRef!==i.originalRef||!['done','failed'].includes(result.state))throw new Error('AI result identity mismatch.');return result;}catch(e){return {state:'failed',error:'Cloud AI result is invalid. Original photo retained; retry AI.'};}}
function bgPhotoStatus(id,itemId,token){requireOwner_();return withDraftLock_(()=>{
  const f=draftFolder_(id,false),m=readDraft_(f),i=m.items.find(x=>x.id===itemId);
  if(!i||i.saved||i.state!=='queued'||(i.aiToken||i.id)!==token)throw new Error('SESSION_CONFLICT: queued photo changed.');
  const result=bgAiResult_(f,i);if(result)return result;
  // Resume means reuse the original token only, never silently start another inference.
  if(isCapacityOverflow_(i))return {state:'failed',error:'Stored AI result unavailable. Original photo retained. Use Retry AI to request a new analysis.'};
  if(!bgWorkerInstalled_())throw new Error('Background worker not installed.');
  bgProps_().setProperty(bgAiKey_(id),'1');if(!bgRecentSession())bgProps_().setProperty(BG_PREFIX_+'RECENT',id);const retry=bgAiRetry_(f,i);return {state:'queued',retry};
});}
function bgAiStep_(id){
  const work=withDraftLock_(()=>{
    const f=draftFolder_(id,false),m=readDraft_(f);if(!m)throw new Error('Missing draft.');
    const pending=m.items.slice().reverse().filter(x=>!x.saved&&x.state==='queued'&&!isCapacityOverflow_(x)&&!bgAiResult_(f,x));
    const i=pending.find(x=>bgAiRetry_(f,x).next<=Date.now());
    if(!i){if(!pending.length)bgProps_().deleteProperty(bgAiKey_(id));return null;}
    return {i,data:assetData_(f,i.originalRef)};
  });
  if(!work)return false;
  const i=work.i;let outcome;
  try{outcome={state:'done',analysis:analyzeSceneV165(work.data,bgAiArea_(i))};}
  catch(e){outcome={state:'failed',error:String(e.message||e).slice(0,500)};}
  withDraftLock_(()=>{
    const f=draftFolder_(id,false),m=readDraft_(f),current=m.items.find(x=>x.id===i.id);
    if(!current||current.saved||current.state!=='queued'||bgAiFileName_(current)!==bgAiFileName_(i)||current.originalRef!==i.originalRef||bgAiArea_(current)!==bgAiArea_(i))return;
    if(!bgAiResult_(f,current)&&outcome.state==='failed'&&bgAiTransient_(outcome.error)){bgAiWriteRetry_(f,current,outcome.error);return;}
    if(!bgAiResult_(f,current))f.createFile(bgAiFileName_(current),JSON.stringify({...outcome,itemId:i.id,token:i.aiToken||i.id,area:bgAiArea_(i),originalRef:i.originalRef}),MimeType.PLAIN_TEXT);
  });return true;
}
function bgReportStep_(id){
  const j=withDraftLock_(()=>bgJob_(id));
  if(!bgActive_(j)||j.next>Date.now())return false;
  let done=false,advance=false;
  try{
    const m=withDraftLock_(()=>readDraft_(draftFolder_(id,false)));
    if(!m)throw new Error('CHECKPOINT_INVALID: missing report session.');
    if(bgDigest_(m)!==j.digest)throw new Error('SESSION_CONFLICT: report inventory changed.');
    if(j.kind==='finalize'){
      const ids=nextCommitIds_(m);
      if(ids.length){const r=commitDraftBatch(id,m.rev,ids,j.token);if(r.error)throw new Error(r.error);}
      else done=!!createDraftReport(id,m.rev,j.token).reportDone;
    }else{
      const areas=areaGroups_(m).map(g=>g[0]),group=j.plan[j.index].map(n=>areas[n]);
      advance=!!createAreaReport(id,m.rev,group,j.token).areaReportDone;
      done=advance&&j.index+1===j.plan.length;
    }
    withDraftLock_(()=>{const cur=bgJob_(id);if(!bgActive_(cur)||cur.token!==j.token)return;if(advance)cur.index++;cur.state=done?'done':'queued';cur.attempts=0;cur.error='';cur.updated=Date.now();cur.next=0;bgWriteJob_(cur);});
  }catch(e){
    Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'export-error',sessionId:id,error:String(e.message||e).slice(0,500)}));
    withDraftLock_(()=>{const cur=bgJob_(id);if(!bgActive_(cur)||cur.token!==j.token)return;cur.attempts++;cur.error=String(e.message||e).slice(0,500);cur.updated=Date.now();cur.next=Date.now()+60000*Math.min(5,cur.attempts);const contention=/lock|penguncian|STATUS_BUSY/i.test(cur.error);if(cur.attempts>=(contention?12:3)||/SESSION_CONFLICT|PARTIAL_COMMIT|CHECKPOINT_INVALID|MASTER_GALLERY_CONFLICT|MASTER_PHOTO_MISSING|REPORT_IMAGE_PREP_REQUIRED|REPORT_IMAGE_INVALID/.test(cur.error))cur.state='failed';bgWriteJob_(cur);});
  }return true;
}
// A lease exceeds the Apps Script execution ceiling; overlapping trigger/RPC runs cannot claim the same job.
function visualtoryBackgroundWorker(){requireOwner_();return visualtoryWorkerInternal_();}
function visualtoryTrigger_() {
  if (requireWorkerOwner_().getProperty('VT_READY') !== '1') return;
  return visualtoryWorkerInternal_();
}
function visualtoryWorkerInternal_(){vtWorkerContext_=true;try{return visualtoryWorkerLoop_();}finally{vtWorkerContext_=false;}}
function visualtoryWorkerLoop_(){
  requireReady_();
  const p=bgProps_(),token=Utilities.getUuid(),key=BG_PREFIX_+'LEASE';
  const observed=p.getProperty(key);if(observed&&JSON.parse(observed).until>Date.now())return {busy:true};
  const claimed=withDraftLock_(()=>{const raw=p.getProperty(key),lease=raw?JSON.parse(raw):null;if(lease&&lease.until>Date.now())return false;p.setProperty(key,JSON.stringify({token,until:Date.now()+8*60000}));return true;});
  if(!claimed)return {busy:true};
  const start=Date.now();let steps=0;const deferredAI=new Set();reportReadCache_=null;
  try{
    for(let n=0;n<24&&Date.now()-start<210000;n++){
      const props=p.getProperties();
      const reports=Object.keys(props).filter(k=>k.startsWith(BG_PREFIX_+'REPORT_')).map(k=>JSON.parse(props[k])).filter(j=>bgActive_(j)&&j.next<=Date.now()).map(j=>j.sessionId);
      const ai=Object.keys(props).filter(k=>k.startsWith(BG_PREFIX_+'AI_')).map(k=>k.slice((BG_PREFIX_+'AI_').length)).filter(id=>!deferredAI.has(id));
      const prep=Object.keys(props).filter(k=>k.startsWith(BG_PREFIX_+'PREP_')).filter(k=>{try{const q=JSON.parse(props[k]);return q.cursor<q.total;}catch(_){return false;}}).map(k=>k.slice((BG_PREFIX_+'PREP_').length)).filter(id=>{const raw=props[BG_PREFIX_+'REPORT_'+id];return !raw||!bgActive_(JSON.parse(raw));});
      // AI and accepted reports retain priority; one bounded speculative step every fourth turn.
      let kind,ids,step;
      if(prep.length&&!reports.length&&n%4===3){kind='PREP';ids=prep;step=bgPrepStep_;}
      else if(ai.length&&(!reports.length||n%2===1)){kind='AI';ids=ai;step=bgAiStep_;}
      else if(reports.length){kind='REPORT';ids=reports;step=bgReportStep_;}
      else if(ai.length){kind='AI';ids=ai;step=bgAiStep_;}
      else if(prep.length){kind='PREP';ids=prep;step=bgPrepStep_;}
      else if(Object.keys(props).some(k=>k.startsWith("VISUALTORY_ASSET_QUEUE_"))){const ids=Object.keys(props).filter(k=>k.startsWith("VISUALTORY_ASSET_QUEUE_")).map(k=>k.slice("VISUALTORY_ASSET_QUEUE_".length));kind="ASSETS";ids.sort();step=projectAssetStep_;try{step(bgRoundRobin_(p,kind,ids));}catch(e){Logger.log("Project assets: "+e.message);break;}continue;}
      else {const photos=Object.keys(props).filter(k=>k.startsWith('VISUALTORY_PROJECT_PHOTOS_'));if(!photos.length)break;try{projectPhotoStep_(photos[0].slice('VISUALTORY_PROJECT_PHOTOS_'.length));}catch(e){Logger.log('Project photo: '+e.message);break;}continue;}
      try{const id=bgRoundRobin_(p,kind,ids);if(step(id))steps++;else if(kind==='AI')deferredAI.add(id);}catch(e){Logger.log('Background step failed: '+e.message);}
    }
  }finally{reportReadCache_=null;withDraftLock_(()=>{const raw=p.getProperty(key);if(raw&&JSON.parse(raw).token===token)p.deleteProperty(key);});}
  return {steps};
}

// speculative, private area table preparation. Never edits the inventory manifest,
// commits rows, calls Gemini or publishes a report. Only exact content matches can be reused.
function nextCommitIds_(m){
  return areaGroups_(m).flatMap(g=>g[1]).filter(i=>!i.saved).slice(0,COMMIT_BATCH_SIZE).map(i=>i.id);
}
function bgRoundRobin_(p,kind,ids){
  const sorted=[...new Set(ids)].sort(),key=BG_PREFIX_+'CURSOR_'+kind,last=p.getProperty(key)||'';
  const id=sorted.find(x=>x>last)||sorted[0];p.setProperty(key,id);return id;
}
function pipelineHash_(value){
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(value),Utilities.Charset.UTF_8)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function pipelineBlobHash_(blob){
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,blob.getBytes()));
}
function pipelineSegment_(m,area,entries){
  return {area,entries,key:pipelineHash_(['area-table-v1',m.id,area,entries.map(i=>[i.id,i.description,i.category,i.quantity,i.unit,i.cropRef,i.cropVersion])])};
}
function pipelineEligible_(i){return i.state==='ready'&&!entryIssues_({...i,saved:false}).length&&!!i.cropRef&&!!i.cropVersion;}
function pipelinePlan_(m){
  if(!m.captureArea||m.report||!m.property||!m.room)return [];
  const out=[];
  for(const [area,entries] of areaGroups_(m)){
    if(area===m.captureArea||entries.some(i=>!pipelineEligible_(i))||entries.every(i=>i.saved))continue;
    for(let n=0;n<entries.length;n+=PIPELINE_SEGMENT_SIZE)out.push(pipelineSegment_(m,area,entries.slice(n,n+PIPELINE_SEGMENT_SIZE)));
  }
  return out;
}
function pipelineKey_(id){return BG_PREFIX_+'PREP_'+validDraftId_(id);}
function pipelineQueue_(m){const plan=pipelinePlan_(m);return {plan,signature:pipelineHash_(plan.map(s=>s.key))};}
function trackPipeline_(m){
  const p=bgProps_(),key=pipelineKey_(m.id),q=pipelineQueue_(m);
  if(!q.plan.length){p.deleteProperty(key);return;}
  const raw=p.getProperty(key);let old;try{old=raw?JSON.parse(raw):null;}catch(_){}
  if(!old||old.signature!==q.signature)p.setProperty(key,JSON.stringify({signature:q.signature,cursor:0,total:q.plan.length}));
}
function pipelineFileName_(segment){return 'visualtory-area-table-v1-'+segment.key;}
function pipelineFile_(folder,segment){
  const f=namedFile_(folder,pipelineFileName_(segment));
  if(!f||f.isTrashed())return null;
  let marker;try{marker=JSON.parse(f.getDescription());}catch(_){return null;}
  if(!marker||marker.key!==segment.key||!Array.isArray(marker.hashes)||marker.hashes.length!==segment.entries.length||marker.hashes.some(x=>typeof x!=='string'||!x))return null;
  return {file:f,marker};
}
function fitReportCrop_(img){const w=img.getWidth(),h=img.getHeight(),scale=Math.min(1,100/w,66/h);img.setWidth(Math.max(1,Math.round(w*scale))).setHeight(Math.max(1,Math.round(h*scale)));}
function prepareAreaTable_(m,folder,segment){
  if(pipelineFile_(folder,segment))return false;
  let docId='';const started=Date.now();
  try{
    const hashes=[],blobs=segment.entries.map(i=>{const bytes=assetBytes_(folder,i.cropRef);const blob=Utilities.newBlob(bytes,'image/jpeg',i.id+'.jpg');hashes.push(pipelineBlobHash_(blob));return blob;});
    const doc=DocumentApp.create(pipelineFileName_(segment));docId=doc.getId();
    const table=reportTable_(doc.getBody(),[['No','Category','Description','Quantity','Photo'],...segment.entries.map((i,j)=>[String(j+1),normalizeCategory_(i.category),clean_(i.description,500),i.quantity+' '+i.unit,''])],[30,90,190,70,125]);
    blobs.forEach((blob,j)=>fitReportCrop_(table.getRow(j+1).getCell(4).getChild(0).asParagraph().appendInlineImage(blob)));
    doc.saveAndClose();
    // Publish private cache only after successful save. Originals and committed photos are untouched.
    const f=DriveApp.getFileById(docId);f.setDescription(JSON.stringify({key:segment.key,hashes}));f.moveTo(folder);
    Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'area-prep',sessionId:m.id,area:segment.area,entries:segment.entries.length,ms:Date.now()-started}));return true;
  }catch(e){if(docId)try{DriveApp.getFileById(docId).setTrashed(true);}catch(_){}throw e;}
}
function bgPrepStep_(id){
  const work=withDraftLock_(()=>{
    const p=bgProps_(),key=pipelineKey_(id),raw=p.getProperty(key);if(!raw)return null;
    if(bgActive_(bgJob_(id))) {p.deleteProperty(key);return null;}
    const state=JSON.parse(raw),folder=draftFolder_(id,false),m=readDraft_(folder);
    if(!m){p.deleteProperty(key);return null;}
    const q=pipelineQueue_(m);
    if(q.signature!==state.signature){trackPipeline_(m);return null;}
    if(state.cursor>=q.plan.length)return null;
    return {m,folder,segment:q.plan[state.cursor],state,key};
  });
  if(!work)return false;
  try{prepareAreaTable_(work.m,work.folder,work.segment);}catch(e){Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'area-prep-fallback',sessionId:id,error:String(e.message||e).slice(0,300)}));}
  // Preparation is speculative. Skip failures; final renderer remains authoritative.
  withDraftLock_(()=>{const p=bgProps_(),raw=p.getProperty(work.key);if(!raw)return;const s=JSON.parse(raw);if(s.signature===work.state.signature&&s.cursor===work.state.cursor){s.cursor++;p.setProperty(work.key,JSON.stringify(s));}});
  return true;
}
function pipelineReportChunk_(m,ordered,offset,prior){
  const regular=reportChunkEntries_(ordered,offset,prior);
  if(m.liveSheet||!m.captureArea||!regular.length||!pipelineCachedCandidate_(m,regular))return regular;
  // Round the end down to an area/segment boundary where possible, without increasing the runtime cap.
  let boundary=0,at=0;
  for(const [,entries] of areaGroups_(m)){
    for(let k=PIPELINE_SEGMENT_SIZE;k<entries.length;k+=PIPELINE_SEGMENT_SIZE){const end=at+k;if(end>offset&&end<=offset+regular.length)boundary=Math.max(boundary,end);}
    at+=entries.length;if(at>offset&&at<=offset+regular.length)boundary=Math.max(boundary,at);
  }
  return boundary-offset>=Math.min(10,regular.length)?ordered.slice(offset,boundary):regular;
}
function pipelineCandidate_(m,entries){
  if(!entries.length)return null;
  const area=itemArea_(m,entries[0]),group=areaGroups_(m).find(g=>g[0]===area);
  if(!group)return null;
  const index=group[1].findIndex(i=>i.id===entries[0].id);
  if(index<0||index%PIPELINE_SEGMENT_SIZE!==0)return null;
  const chunk=group[1].slice(index,index+PIPELINE_SEGMENT_SIZE);
  if(chunk.length>entries.length||chunk.some((i,n)=>i.id!==entries[n].id||!pipelineEligible_(i)))return null;
  return pipelineSegment_(m,area,chunk);
}
function pipelineCachedCandidate_(m,entries){
  try{const segment=pipelineCandidate_(m,entries);if(!segment)return null;const cached=pipelineFile_(draftFolder_(m.id,false),segment);return cached?{...segment,cached}:null;}catch(e){Logger.log('Prepared cache lookup fallback: '+String(e.message||e));return null;}
}
function appendPreparedTable_(body,m,segment,records,first){
  // Do not trust stale prepared tables. Compare the final spreadsheet data and actual photo bytes.
  // A missing/changed/corrupt cache falls back to the standard renderer, not a blocked export.
  let table;
  try{
    const cached=segment.cached||pipelineFile_(draftFolder_(m.id,false),segment);if(!cached)return false;
    if(records.length!==segment.entries.length)return false;
    for(let j=0;j<records.length;j++){
      const i=segment.entries[j],r=records[j];
      if(r.entryId!==i.id||r.area!==segment.area||r.description!==clean_(i.description,500)||r.category!==normalizeCategory_(i.category)||r.quantity!==i.quantity+' '+i.unit)return false;
      if(pipelineBlobHash_(DriveApp.getFileById(r.fileId).getBlob())!==cached.marker.hashes[j])return false;
    }
    const tables=DocumentApp.openById(cached.file.getId()).getBody().getTables();
    if(tables.length!==1||tables[0].getNumRows()!==records.length+1)return false;
    table=tables[0].copy();
    for(let j=0;j<records.length;j++){
      const row=table.getRow(j+1),r=records[j];
      if(row.getNumCells()!==5||row.getCell(1).getText()!==r.category||row.getCell(2).getText()!==r.description||row.getCell(3).getText()!==r.quantity)return false;
      const paragraph=row.getCell(4).getChild(0).asParagraph();let images=0;
      for(let k=0;k<paragraph.getNumChildren();k++)if(paragraph.getChild(k).getType()===DocumentApp.ElementType.INLINE_IMAGE)images++;
      if(images!==1)return false;
      row.getCell(0).editAsText().setText(String(first+j)).setFontSize(10);
    }
  }catch(e){Logger.log('Prepared table rejected: '+String(e.message||e));return false;}
  // An uncertain append must not leave duplicate rows in a published checkpoint.
  const before=body.getNumChildren();
  try{body.appendTable(table);Logger.log('VISUALTORY_BENCH '+JSON.stringify({stage:'area-prep-hit',sessionId:m.id,area:segment.area,entries:records.length}));return true;}
  catch(e){try{for(let count=body.getNumChildren()-before;count>0;count--){const n=body.getNumChildren();body.removeChild(body.getChild(n-1));if(body.getNumChildren()!==n-1)throw Error('Rollback did not remove child.');}if(body.getNumChildren()!==before)throw Error('Rollback child count mismatch.');}catch(rollback){throw Error('PREP_APPEND_RETRY: '+String(rollback.message||rollback));}Logger.log('Prepared table append fallback: '+String(e.message||e));return false;}
}

// session-isolated, link-only sheet. Legacy sessions retain their original path.
function liveFields_(m,i){return [String(i.description||''),Number(i.quantity)||0,String(i.unit||'pcs'),normalizeCategory_(i.category),itemArea_(m,i)];}
function liveMerge_(base,web,sheet){return web.map((v,k)=>{const w=String(v),b=String(base[k]),x=String(sheet[k]);if(w!==b&&x!==b&&w!==x)throw new Error('LIVE_CONFLICT: field '+(k+1)+' edited in both places');return w===b?sheet[k]:v;});}
function legacyLiveSync_(folder,m,finalize){
  if(!m.property||!m.items.length&&!m.sheetUrl)return;
  const ss=SpreadsheetApp.openById(inventorySheetId_()),title='Live '+validDraftId_(m.id),headers=['Description','Quantity','Unit','Category','Area','Photo link','Status','Entry ID','Sync baseline','Photo file ID'];
  let sh=ss.getSheetByName(title);
  if(!sh){sh=ss.insertSheet(title);sh.getRange(1,1,1,10).setValues([headers]).setFontWeight('bold');sh.setFrozenRows(1);sh.hideColumns(8,3);sh.setColumnWidth(1,320);sh.setColumnWidth(6,240);}
  if(JSON.stringify(sh.getRange(1,1,1,10).getValues()[0])!==JSON.stringify(headers))throw new Error('LIVE_SCHEMA: unexpected sheet columns');
  const n=Math.max(0,sh.getLastRow()-1),old=n?sh.getRange(2,1,n,10).getValues():[],map=new Map();
  old.forEach(r=>{if(!r[7]||map.has(String(r[7])))throw new Error('LIVE_CONFLICT: missing or duplicate Entry ID');map.set(String(r[7]),r);});
  const rows=[];
  for(const i of m.items){
    if(i.state!=='ready'&&!i.saved)continue;
    const prior=map.get(i.id),web=liveFields_(m,i),merged=prior?liveMerge_(JSON.parse(prior[8]),web,prior.slice(0,5)):web;
    const qty=Number(merged[1]),unit=String(merged[2]),desc=clean_(merged[0],500),area=areaName_(merged[4]),cat=normalizeCategory_(merged[3]);
    if(finalize&&(!desc||!area||!Number.isInteger(qty)||qty<1||qty>10000||!['unit','pcs','pair','set'].includes(unit)))throw new Error('LIVE_VALIDATION: '+i.id);
    const ref=i.cropRef||i.originalRef,file=namedFile_(folder,ref);if(!file)throw new Error('LIVE_PHOTO: '+i.id);
    const fileId=file.getId();
    if(finalize){Object.assign(i,{description:desc,quantity:qty,unit,category:cat,area,liveFileId:fileId});}
    const fields=[desc,qty,unit,cat,area];
    // Keep baseline as web values until the web manifest accepts manual edits at finalization.
    rows.push([safeText_(desc),qty,unit,safeText_(cat),safeText_(area),'https://drive.google.com/open?id='+fileId,finalize?'Final':entryIssues_(i).length?'Pending Review':'Draft',i.id,JSON.stringify(finalize?fields:web),fileId]);
  }
  if(rows.length>sh.getMaxRows()-1)sh.insertRowsAfter(sh.getMaxRows(),rows.length-sh.getMaxRows()+1);
  if(rows.length)sh.getRange(2,1,rows.length,10).setValues(rows);
  if(n>rows.length)sh.getRange(rows.length+2,1,n-rows.length,10).clearContent();
  SpreadsheetApp.flush();m.sheetUrl=ss.getUrl()+'#gid='+sh.getSheetId();
}


// project workbook is bound to immutable session ID, not property name.
const PROJECT_HEADERS_=['No','Description','Quantity','Photo','Unit','Category','Area','Photo link','Status','Entry ID','Sync baseline','Photo file ID','Date'];
function projectBook_(folder,m){
  const p=PropertiesService.getScriptProperties(),key='VISUALTORY_PROJECT_BOOK_'+m.id;
  const dest=m.projectAssets?projectAssetRoot_(m):folder;
  let id=p.getProperty(key);
  if(!id){
    const name='VISUALTORY - '+m.property+' - '+m.id;
    const files=dest.getFilesByName(name);
    if(files.hasNext()){const f=files.next();if(files.hasNext()||f.getMimeType()!==MimeType.GOOGLE_SHEETS)throw new Error('PROJECT_BOOK_CONFLICT');id=f.getId();}
    else{id=SpreadsheetApp.create(name).getId(); DriveApp.getFileById(id).moveTo(dest);}
    p.setProperty(key,id);
  }
  const ss=SpreadsheetApp.openById(id);
  const file=DriveApp.getFileById(id);if(!hasParent_(file,dest.getId()))file.moveTo(dest);
  m.sheetUrl=ss.getUrl();return ss;
}
function projectAreaTitle_(area){
  const name=area.replace(/[\[\]:*?\/\\]/g,'-').trim().slice(0,75)||'Area';
  const hash=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,area,Utilities.Charset.UTF_8).slice(0,5).map(x=>('0'+(x&255).toString(16)).slice(-2)).join('');
  return name+' - '+hash;
}
function projectTab_(ss,title){
  let sh=ss.getSheetByName(title);if(sh)return sh;
  sh=ss.insertSheet(title);sh.getRange(1,1,1,13).setValues([PROJECT_HEADERS_]).setBackground('#151515').setFontColor('#ffffff').setFontWeight('bold').setVerticalAlignment('bottom');
  sh.setFrozenRows(1);sh.setRowHeight(1,88);sh.setColumnWidth(2,320);sh.setColumnWidth(4,170);sh.hideColumns(10,3);
  sh.insertImage(visualtoryLogoBlob_(),2,1).setAltTextTitle('Visualtory Property - header logo').setWidth(140).setHeight(55);
  return sh;
}
function liveSync_(folder,m,finalize){
  if(!m.projectSheet)return legacyLiveSync_(folder,m,finalize);
  if(!m.property||!m.items.length&&!m.sheetUrl)return;
  if(m.projectAssets){projectAssetRoot_(m);PropertiesService.getScriptProperties().setProperty("VISUALTORY_ASSET_QUEUE_"+m.id,"0");}
  const ss=projectBook_(folder,m),map=new Map(),tabs=new Map(),groups=new Map();
  for(const sh of ss.getSheets()){
    if(sh.getLastRow()===0)continue;
    const h=sh.getRange(1,1,1,13).getValues()[0];
    if(JSON.stringify(h)!==JSON.stringify(PROJECT_HEADERS_))continue;
    const n=sh.getLastRow()-1,rows=n?sh.getRange(2,1,n,13).getValues():[];tabs.set(sh.getName(),{sh,rows});
    rows.forEach(r=>{const id=String(r[9]);if(!id||map.has(id))throw new Error('PROJECT_ROW_CONFLICT: missing or duplicate ID');map.set(id,r);});
  }
  for(const i of m.items){
    if(i.state!=='ready'&&!i.saved)continue;
    const prior=map.get(i.id),web=liveFields_(m,i),merged=prior?liveMerge_(JSON.parse(prior[10]),web,[prior[1],prior[2],prior[4],prior[5],prior[6]]):web;
    const desc=clean_(merged[0],500),qty=Number(merged[1]),unit=String(merged[2]),cat=normalizeCategory_(merged[3]),area=areaName_(merged[4]);
    if(!desc||!area||!Number.isInteger(qty)||qty<1||qty>10000||!['unit','pcs','pair','set'].includes(unit))throw new Error('LIVE_VALIDATION: '+i.id);
    const file=namedFile_(folder,i.cropRef||i.originalRef);if(!file)throw new Error('LIVE_PHOTO: '+i.id);const fid=file.getId();
    if(finalize)Object.assign(i,{description:desc,quantity:qty,unit,category:cat,area,liveFileId:fid});
    const title=projectAreaTitle_(area);if(!groups.has(title))groups.set(title,[]);const rows=groups.get(title);
    rows.push([rows.length+1,safeText_(desc),qty,'',unit,safeText_(cat),safeText_(area),'https://drive.google.com/open?id='+fid,finalize?'Final':entryIssues_(i).length?'Pending Review':'Draft',i.id,JSON.stringify(finalize?[desc,qty,unit,cat,area]:web),fid,m.date]);
  }
  for(const title of new Set([...tabs.keys(),...groups.keys()])){
    const old=tabs.get(title),sh=old?old.sh:projectTab_(ss,title),rows=groups.get(title)||[],n=old?old.rows.length:0;
    // Remove stale anchors before row order changes; background worker restores missing photos.
    for(const img of sh.getImages()){
      const r=img.getAnchorCell().getRow();if(r===1)continue;
      const row=rows[r-2];if(!row||img.getAltTextTitle()!=='VISUALTORY:'+row[9]+':'+row[11])img.remove();
    }
    if(rows.length>sh.getMaxRows()-1)sh.insertRowsAfter(sh.getMaxRows(),rows.length-sh.getMaxRows()+1);
    if(rows.length){sh.getRange(2,1,rows.length,13).setValues(rows).setVerticalAlignment('middle');if(rows.length>n)sh.setRowHeights(n+2,rows.length-n,110);}
    if(n>rows.length)sh.getRange(rows.length+2,1,n-rows.length,13).clearContent();
  }
  const blank=ss.getSheetByName('Sheet1');if(blank&&blank.getLastRow()===0&&ss.getSheets().length>1)ss.deleteSheet(blank);
  SpreadsheetApp.flush();PropertiesService.getScriptProperties().setProperty('VISUALTORY_PROJECT_PHOTOS_'+m.id,ss.getId());
}
function projectPhotoStep_(id){
  return withDraftLock_(()=>{
    const p=PropertiesService.getScriptProperties(),key='VISUALTORY_PROJECT_PHOTOS_'+id,bid=p.getProperty(key);if(!bid)return false;
    const ss=SpreadsheetApp.openById(bid);let count=0;
    for(const sh of ss.getSheets()){
      if(sh.getLastRow()<2||JSON.stringify(sh.getRange(1,1,1,13).getValues()[0])!==JSON.stringify(PROJECT_HEADERS_))continue;
      const rows=sh.getRange(2,10,sh.getLastRow()-1,3).getValues(),existing=new Set(sh.getImages().map(x=>x.getAltTextTitle()));
      for(let k=0;k<rows.length;k++){
        const [entry,,fid]=rows[k],tag='VISUALTORY:'+entry+':'+fid;if(existing.has(tag))continue;
        const blob=DriveApp.getFileById(fid).getBlob();const img=sh.insertImage(blob,4,k+2).setAltTextTitle(tag);
        const w=img.getWidth(),h=img.getHeight(),scale=Math.min(160/w,100/h,1);img.setWidth(Math.max(1,Math.round(w*scale))).setHeight(Math.max(1,Math.round(h*scale)));
        if(++count>=3)return true;
      }
    }
    p.deleteProperty(key);return count>0;
  });
}

function hasParent_(file, id) {
  const parents = file.getParents();
  while (parents.hasNext()) if (parents.next().getId() === id) return true;
  return false;
}

// project presentation folders; session files remain canonical.
function projectChild_(parent,name){const it=parent.getFoldersByName(name);if(!it.hasNext())return parent.createFolder(name);const f=it.next();if(it.hasNext())throw new Error('PROJECT_FOLDER_CONFLICT: '+name);return f;}
function projectAssetRoot_(m){
  const parent=DriveApp.getFolderById(projectFolderId_()),p=PropertiesService.getScriptProperties(),key='VISUALTORY_ASSET_ROOT_'+validDraftId_(m.id);
  let id=p.getProperty(key),f;if(id){f=DriveApp.getFolderById(id);if(f.isTrashed()||!hasParent_(f,parent.getId()))throw new Error('PROJECT_FOLDER_INVALID');}
  else{f=projectChild_(parent,safeReportNamePart_(m.property,80)+' - '+m.id);p.setProperty(key,f.getId());}
  m.projectFolderUrl=f.getUrl();return f;
}
function projectAssetPlan_(m){
  const out=[],seen=new Set();for(const i of m.items){const area=projectAreaTitle_(i.area||m.room||'Other');for(const [kind,ref] of [['Master Photos',i.originalRef],['Item Crops',i.cropRef]]){if(!ref)continue;const key=kind+'|'+area+'|'+ref;if(seen.has(key))continue;seen.add(key);out.push({kind,area,ref});}}return out;
}
function projectAssetStep_(id){return withDraftLock_(()=>{
  const p=PropertiesService.getScriptProperties(),key='VISUALTORY_ASSET_QUEUE_'+validDraftId_(id),raw=p.getProperty(key);if(raw===null)return false;
  const session=draftFolder_(id,false),m=readDraft_(session);if(!m.projectAssets){p.deleteProperty(key);return false;}
  const root=projectAssetRoot_(m),plan=projectAssetPlan_(m),offset=Number(raw);if(!Number.isInteger(offset)||offset<0)throw new Error('ASSET_CURSOR_INVALID');
  projectChild_(root,'PDF Reports');
  for(const x of plan.slice(offset,offset+5)){const dest=projectChild_(projectChild_(root,x.kind),x.area),source=namedFile_(session,x.ref);if(!source)throw new Error('PROJECT_ASSET_MISSING: '+x.ref);
    const it=dest.getFilesByName(x.ref);let found=false;while(it.hasNext()){const f=it.next();if(f.getMimeType()===MimeType.SHORTCUT&&f.getTargetId()===source.getId())found=true;else throw new Error('PROJECT_ASSET_NAME_CONFLICT');}
    if(!found)dest.createShortcut(source.getId()).setName(x.ref);
  }
  if(offset+5>=plan.length)p.deleteProperty(key);else p.setProperty(key,String(offset+5));return true;
});}

let vtWorkerContext_=false;
function requireOwner_(){
 if(vtWorkerContext_)return requireWorkerOwner_();
 const p=PropertiesService.getScriptProperties(), owner=(p.getProperty('VISUALTORY_OWNER_EMAIL')||'').trim().toLowerCase();
 const active=String(Session.getActiveUser().getEmail()||'').trim().toLowerCase(), effective=String(Session.getEffectiveUser().getEmail()||'').trim().toLowerCase();
 if(!owner||active!==owner||effective!==owner)throw new Error('Access denied. Configure your own owner email and use a private deployment.'); return p;
}
function requireWorkerOwner_(){
 const p=PropertiesService.getScriptProperties(), owner=(p.getProperty('VISUALTORY_OWNER_EMAIL')||'').trim().toLowerCase();
 const effective=String(Session.getEffectiveUser().getEmail()||'').trim().toLowerCase(), active=String(Session.getActiveUser().getEmail()||'').trim().toLowerCase();
 if(!owner||effective!==owner||(active&&active!==owner))throw new Error('Worker owner mismatch.'); return p;
}
function deviceScope_(){return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,ScriptApp.getScriptId()+':'+requireOwner_().getProperty('VISUALTORY_OWNER_EMAIL')).map(b=>('0'+(b&255).toString(16)).slice(-2)).join('');}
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
function getWorkspaceStatus() {
  const p = requireOwner_();
  const ready = p.getProperty('VT_READY') === '1' && CONFIG_KEYS.every(k => !!p.getProperty(k)) && !!p.getProperty('GEMINI_API_KEY');
  return { version: BUILD_VERSION, configured: ready, workerInstalled: ready && bgWorkerInstalled_(),
    company: p.getProperty('VT_COMPANY') || '',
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
    if (p.getProperty('VT_READY') === '1') {
      ensureBackgroundWorker_();
      return getWorkspaceStatus();
    }
    const c = validateSetup_(input);
    // Check the model against the inventory schema before provisioning Drive resources.
    if (!probeInventorySchema_(c).ok) throw new Error('Gemini structured output test failed. Check your model.');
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
    ensureBackgroundWorker_();
    p.setProperties({VT_COMPANY:c.company,VT_TIMEZONE:c.timezone,GEMINI_API_KEY:c.key,GEMINI_MODEL:c.model,VT_READY:'1'});
    return getWorkspaceStatus();
  } finally { lock.releaseLock(); }
}


function inventorySheetId_() { return resourceId_('VT_SHEET_ID'); }
function photoFolderId_() { return resourceId_('VT_PHOTO_FOLDER'); }
function projectFolderId_() { return resourceId_('VT_PROJECT_FOLDER'); }

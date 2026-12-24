// Après « cap add android » : fait apparaître Lecteur dans « Ouvrir avec » / « Partager » et installe le récepteur de fichiers.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const androidDir = path.join(root, 'android', 'app', 'src', 'main');

// 1) Code Java
const javaDir = path.join(androidDir, 'java', 'com', 'roland', 'lecteur');
fs.mkdirSync(javaDir, { recursive: true });
for (const f of ['MainActivity.java', 'IncomingPlugin.java']) {
  fs.copyFileSync(path.join(root, 'native', f), path.join(javaDir, f));
}

// 2) Manifeste : types de fichiers acceptés
const MIMES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-excel', 'application/vnd.ms-powerpoint', 'application/msword',
  'application/epub+zip', 'application/rtf', 'text/rtf',
  'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
  'text/plain', 'text/csv', 'text/tab-separated-values', 'text/markdown', 'text/html',
  'application/json', 'application/xml', 'text/xml',
  'image/*',
];
const EXTS = ['pdf', 'docx', 'xlsx', 'pptx', 'epub', 'odt', 'ods', 'odp', 'rtf', 'md', 'markdown', 'csv', 'tsv', 'txt', 'json', 'html', 'htm', 'log', 'xlsm', 'docm'];
const data = (m) => `                <data android:mimeType="${m}" />`;
const view = (extra) => `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
${extra}
            </intent-filter>`;
const filters = [
  // Fichier ouvert depuis le gestionnaire de fichiers, WhatsApp, Gmail… (type connu)
  view(['content', 'file'].map((s) => `                <data android:scheme="${s}" />`).join('\n') + '\n' + MIMES.map(data).join('\n')),
  // Type inconnu : on filtre par extension dans le nom
  view(`                <data android:scheme="content" />\n                <data android:scheme="file" />\n                <data android:mimeType="*/*" />\n` +
    EXTS.map((e) => `                <data android:pathPattern=".*\\\\.${e}" />`).join('\n') +
    `\n                <data android:host="*" />`),
  // Menu « Partager »
  `
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
${MIMES.map(data).join('\n')}
            </intent-filter>`,
].join('\n');

const mf = path.join(androidDir, 'AndroidManifest.xml');
let xml = fs.readFileSync(mf, 'utf8');
if (!xml.includes('android.intent.action.VIEW')) {
  xml = xml.replace('</activity>', filters + '\n\n        </activity>');
  fs.writeFileSync(mf, xml);
}
console.log('Android : fichiers reçus + Ouvrir avec configurés');

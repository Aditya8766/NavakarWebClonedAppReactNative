const fs = require('node:fs');
const path = require('node:path');

const source = process.env.GOOGLE_SERVICES_JSON;
if (!source) {
  throw new Error('GOOGLE_SERVICES_JSON must be configured as an EAS secret file.');
}

const sourcePath = path.resolve(source);
if (!fs.existsSync(sourcePath)) {
  throw new Error(`GOOGLE_SERVICES_JSON file does not exist: ${sourcePath}`);
}

const config = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
if (config.project_info?.project_id !== 'navkar-agencies-5f8f3') {
  throw new Error('The Google Services file does not match the Navkar Firebase project.');
}
if (config.client?.[0]?.client_info?.android_client_info?.package_name !== 'com.navkaragenciesapp') {
  throw new Error('The Google Services file does not match com.navkaragenciesapp.');
}

const targetPath = path.resolve(__dirname, '..', 'android', 'app', 'google-services.json');
fs.copyFileSync(sourcePath, targetPath);
console.log('Installed the EAS Firebase Android configuration.');

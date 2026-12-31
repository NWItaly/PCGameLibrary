const fs = require('node:fs');
const path = require('node:path');

const packagePath = path.resolve(__dirname, '..', 'package.json');
const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
const [major, minor, patch] = packageJson.version.split('.').map(Number);

if (![major, minor, patch].every(Number.isInteger)) {
  throw new Error(`Invalid package version: ${packageJson.version}`);
}

packageJson.version = `${major}.${minor}.${patch + 1}`;
fs.writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);

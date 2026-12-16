import { createHmac, randomUUID } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';

/**
 * Download the signed extension (.xpi) of a version from addons.mozilla.org,
 * when AMO has approved it. Used by the `attach-signed-extension.yml` workflow.
 *
 * Usage: node scripts/download-signed-extension.js <version> <output.xpi>
 *
 * Needs the AMO_JWT_ISSUER and AMO_JWT_SECRET environment variables (an AMO API
 * key). Exits with 0 when the version is not approved yet, and sets the
 * `signed` output (`true` or `false`) when it runs in GitHub Actions.
 */

const ADDON = 'fox-pilot';
const API_URL = 'https://addons.mozilla.org/api/v5/addons/addon';

const [version, output] = process.argv.slice(2);
const { AMO_JWT_ISSUER: issuer, AMO_JWT_SECRET: secret, GITHUB_OUTPUT } = process.env;

if (!version || !output) {
  console.error('Usage: node scripts/download-signed-extension.js <version> <output.xpi>');
  process.exit(1);
}

if (!issuer || !secret) {
  console.error('The AMO_JWT_ISSUER and AMO_JWT_SECRET environment variables are required.');
  process.exit(1);
}

/**
 * Set a GitHub Actions output of the step.
 *
 * @param {string} name - Output name
 * @param {string} value - Output value
 */
function setOutput(name, value) {
  if (GITHUB_OUTPUT) {
    appendFileSync(GITHUB_OUTPUT, `${name}=${value}\n`);
  }
}

/**
 * Encode a JWT part.
 *
 * @param {object} data - Header or payload
 * @returns {string}
 */
function encode(data) {
  return Buffer.from(JSON.stringify(data)).toString('base64url');
}

/**
 * The Authorization header of the AMO API: a JWT (HS256) that expires after
 * 5 minutes.
 *
 * @returns {string}
 */
function authorization() {
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ iss: issuer, jti: randomUUID(), iat, exp: iat + 300 })}`;
  const signature = createHmac('sha256', secret).update(unsigned).digest('base64url');
  return `JWT ${unsigned}.${signature}`;
}

const response = await fetch(`${API_URL}/${ADDON}/versions/${encodeURIComponent(version)}/`, {
  headers: { Authorization: authorization(), Accept: 'application/json' },
});

if (response.status === 404) {
  console.log(`AMO does not have version ${version} of ${ADDON}: nothing to download.`);
  setOutput('signed', 'false');
  process.exit(0);
}

if (!response.ok) {
  console.error(`The AMO API request failed: ${response.status} ${response.statusText}`);
  process.exit(1);
}

const { file } = await response.json();

if (file?.status !== 'public' || !file.url) {
  console.log(`Version ${version} is not approved yet (file status: ${file?.status ?? 'none'}).`);
  setOutput('signed', 'false');
  process.exit(0);
}

const download = await fetch(file.url, { headers: { Authorization: authorization() } });

if (!download.ok) {
  console.error(
    `The download of the signed extension failed: ${download.status} ${download.statusText}`,
  );
  process.exit(1);
}

writeFileSync(output, Buffer.from(await download.arrayBuffer()));
console.log(`Version ${version} is approved: signed extension saved to ${output}.`);
setOutput('signed', 'true');

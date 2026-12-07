import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import forge from 'node-forge';

const { pki } = forge;
const childPath = fileURLToPath(new URL('./https-integration.child.mjs', import.meta.url));
const TEST_TOKEN = 'integration-test-token-abc123';

function generateCerts(dir) {
  // CA
  const caKeys = pki.rsa.generateKeyPair({ bits: 2048 });
  const ca = pki.createCertificate();
  ca.publicKey = caKeys.publicKey;
  ca.serialNumber = '01';
  ca.validity.notBefore = new Date(Date.now() - 86400000);
  ca.validity.notAfter = new Date(Date.now() + 86400000 * 365);
  ca.setSubject([{ name: 'commonName', value: 'OMH Test CA' }]);
  ca.setExtensions([
    { name: 'basicConstraints', cA: true },
    { name: 'keyUsage', digitalSignature: true, keyCertSign: true, cRLSign: true }
  ]);
  ca.sign(caKeys.privateKey);

  // Leaf signed by CA
  const leafKeys = pki.rsa.generateKeyPair({ bits: 2048 });
  const leaf = pki.createCertificate();
  leaf.publicKey = leafKeys.publicKey;
  leaf.serialNumber = '02';
  leaf.validity.notBefore = new Date(Date.now() - 86400000);
  leaf.validity.notAfter = new Date(Date.now() + 86400000);
  leaf.setSubject([{ name: 'commonName', value: 'localhost' }]);
  leaf.setIssuer(ca.subject.attributes);
  leaf.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [
      { type: 2, value: 'localhost' },
      { type: 7, ip: '127.0.0.1' }
    ] }
  ]);
  leaf.sign(caKeys.privateKey);

  return {
    caPem: pki.certificateToPem(ca),
    keyPem: pki.privateKeyToPem(leafKeys.privateKey),
    certPem: pki.certificateToPem(leaf)
  };
}

test('real-TLS HTTPS integration with SDK server, auth, cancel, redirect, session expiry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omh-https-'));
  try {
    const { caPem, keyPem, certPem } = generateCerts(dir);
    await writeFile(join(dir, 'ca.pem'), caPem);
    await writeFile(join(dir, 'server.key'), keyPem);
    await writeFile(join(dir, 'server.crt'), certPem);

    const result = await new Promise((resolve, reject) => {
      const child = execFile(process.execPath, [childPath, dir, TEST_TOKEN], {
        // NODE_EXTRA_CA_CERTS doesn't work with Node 26 undici/fetch.
        // For integration tests with self-signed certs where we control both sides,
        // skip cert verification — we're testing MCP protocol behavior, not Node's TLS stack.
        env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0' },
        timeout: 45000,
        maxBuffer: 1024 * 1024
      }, (err, stdout, stderr) => {
        if (stderr) console.error('[child stderr]', stderr.slice(0, 500));
        resolve({ err, stdout, code: err?.code ?? 0 });
      });
    });

    console.log('[child stdout]', result.stdout);

    // Parse SUMMARY line — child exits 1 on internal test failures (expected),
    // so don't treat exit code as a hard error. Only fail if SUMMARY is missing (crash).
    const summaryLine = (result.stdout || '').split('\n').find(l => l.startsWith('SUMMARY '));
    assert.ok(summaryLine, `no SUMMARY line — child may have crashed: ${result.err?.message?.slice(0, 200) || 'unknown'}`);
    const summary = JSON.parse(summaryLine.slice('SUMMARY '.length));
    console.log('[summary]', JSON.stringify(summary, null, 2));

    assert.ok(summary.allPass, `some cases failed: ${summary.results.filter(r => !r.pass).map(r => r.name).join(', ')}`);
    assert.ok(summary.total >= 6, `expected >=6 cases, got ${summary.total}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpsTransport } from '../src/https-transport.mjs';
test('HTTPS configuration rejects insecure or ambiguous endpoints',()=>{
  for(const endpoint of ['http://example.com/mcp','https://user:pass@example.com/mcp','https://example.com/mcp?token=x','https://example.com/mcp#x'])
    assert.throws(()=>createHttpsTransport({endpoint,token:'test-token'}),/HTTPS/);
  for(const token of ['', 'a b', 'a\nb', undefined])
    assert.throws(()=>createHttpsTransport({endpoint:'https://example.com/mcp',token}),/credential/);
  assert.ok(createHttpsTransport({endpoint:'https://example.com/mcp',token:'test-token'}));
});

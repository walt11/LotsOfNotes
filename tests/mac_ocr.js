// Run on a local signed bundle. The worker must still be able to load every
// offline variant, without a service, language download or a user's document.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = path.resolve(process.argv[2] || 'dist/LotsOfNotes.app', 'Contents/Resources/build');
const script = fs.readFileSync(path.join(base,'tesseract.js/worker.min.js'),'utf8');
const variants = new Set(script.match(/tesseract-core[-a-z]*\.wasm\.js/g));
async function test() {
  assert.equal(variants.size,6);
  for (const file of variants) {
    const core = await require(path.join(base,'tesseract.js-core',file))();
    const api = new core.TessBaseAPI();
    try {
      const version = api.Version();
      assert.ok(version);
      console.log(file,version);
    } finally {
      core.destroy(api);
    }
  }
}
test().catch(error=>{console.error(error);process.exitCode=1;});

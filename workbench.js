'use strict';
// Exercise the standalone workbench via its visible controls with no network.
const {chromium} = require('playwright-core');
const {pathToFileURL} = require('node:url');
const assert = require('node:assert/strict');
const url = pathToFileURL(process.argv[2] || 'design/demo/EasyVerify.html').href;

async function run() {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  try {
    console.log('Chrome', browser.version());
    for (const [width, height] of [[1440, 960], [851, 800], [390, 844], [320, 640]]) {
      const page = await browser.newPage({viewport:{width,height},offline:true});
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('request', req => { if (req.url() !== url) errors.push(req.url()); });
      page.setDefaultTimeout(8000);
      const layout = async (name) => {
        const overflow = await page.evaluate(() => {
          const outside = [];
          for (const node of document.querySelectorAll('main, .card, input, select, textarea, pre, canvas, .stat, h1, h2, output, #run, #reset')) {
            const rect = node.getBoundingClientRect();
            if (rect.width && (rect.left < -1 || rect.right > innerWidth + 1)) {
              outside.push(node.id || node.tagName);
            }
          }
          if (document.documentElement.scrollWidth > innerWidth + 1) outside.push('page');
          return outside;
        });
        assert.deepEqual(overflow, [], width + 'px ' + name + ' overflows: ' + overflow);
        assert.equal(await page.locator('#error').isVisible(),false);
        const pixels = await page.locator('#wave').evaluate(canvas => {
          const {width,height} = canvas;
          const data = canvas.getContext('2d').getImageData(0,0,width,height).data;
          const colors = new Set(new Uint32Array(data.buffer));
          return {width,height,colors:colors.size};
        });
        assert.ok(pixels.width>220 && pixels.height>=200 && pixels.colors>8, JSON.stringify(pixels));
        console.log(width, name, pixels);
      };
      await page.goto(url);
      assert.equal(await page.inputValue('#task'),'T10');
      assert.deepEqual(await page.locator('#stats b').allTextContents(),['151','131','97','9']);
      await layout('T10');
      await page.screenshot({path:'screenshots/workbench-'+width+'.png',fullPage:true});
      await page.locator('.stat').first().click();
      assert.equal(await page.inputValue('#view'),'Expanded');
      await page.locator('.stat').last().click();
      assert.equal(await page.inputValue('#view'),'Compact');
      await page.selectOption('#protocol','spi-mode3');
      assert.match(await page.textContent('#summary'), /RX 0x96/);
      await page.hover('#wave');
      assert.ok(Number(await page.inputValue('#cursor'))>0);
      await layout('SPI');
      await page.selectOption('#protocol','uart-rx-115200');
      assert.match(await page.textContent('#summary'), /Decoded 0x96/);
      await layout('UART');
      await page.selectOption('#pins','0');
      assert.match(await page.textContent('#summary'), /WAIT TIMEOUT/);
      await page.click('#reset');
      assert.match(await page.textContent('#summary'), /HALT/);
      await page.fill('#source','broken');
      await page.click('#run');
      assert.match(await page.textContent('#error'), /line 1/);
      await page.click('#reset');
      await layout('reset');
      assert.deepEqual(errors,[]);
      await page.close();
      console.log('PASS offline demo',width);
    }
  } finally {
    await browser.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});

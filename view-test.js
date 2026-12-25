'use strict';
const {chromium} = require('playwright-core');
const {pathToFileURL} = require('node:url');
const assert = require('node:assert/strict');
const url=pathToFileURL('EasyVerify-Streams.html').href;
async function run() {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    for (const width of [1440,850,390,320]) {
      const page = await browser.newPage({viewport:{width,height:920},offline:true});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',r=>{if(r.url()!==url)errors.push(r.url());});
      page.setDefaultTimeout(5000);
      await page.goto(url);
      const check=async()=>{
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        const colors=await page.locator('#plot').evaluate(c=>new Set(new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer)).size);
        assert.ok(colors>60);
      };
      assert.equal(await page.inputValue('#seek'),'8490');
      assert.equal(await page.textContent('#retained'),'13 / 64');
      assert.match(await page.textContent('#details'),/Timeout 1/);
      await check();
      await page.screenshot({path:'screenshots/streams-'+width+'.png',fullPage:true});
      await page.click('#prev');
      assert.match(await page.textContent('#details'),/Timeout 0/);
      await page.click('#next');
      await page.click('#ok');
      assert.equal(await page.textContent('#runtime'),'38,741');
      assert.equal(await page.textContent('#retained'),'64 / 64');
      assert.match(await page.textContent('#details'),/Frame 14/);
      await page.click('#wide');
      await page.click('#last');
      assert.equal(await page.inputValue('#seek'),'38399');
      await page.click('#first');
      assert.match(await page.textContent('#pixel'),/Pixel 1 /);
      await page.locator('.swatch').last().click();
      assert.equal(await page.inputValue('#seek'),'36000');
      await page.click('#bad');
      await page.click('#bit');
      assert.match(await page.textContent('#details'),/drive 0/);
      await check();
      assert.deepEqual(errors,[]);
      console.log('PASS offline capture viewer at '+width+' px');
      await page.close();
    }
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});

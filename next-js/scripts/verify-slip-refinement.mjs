import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const [origin,phase="after"] = process.argv.slice(2);
assert.equal(new URL(origin).hostname,"127.0.0.1");
const out="output/playwright/slip-refinement";
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const books=Array.from({length:22},(_,i)=>({id:"b"+i,name:i===0?"Alpha Sport":i===21?"Town Book":"Club "+i,key:"provider"+i,
  global:i%2===0,countries:i%2?["UG"]:[],active:i%3===0,manageBetCodesKey:i===1?null:"provider"+i,shortName:null,
  automaticCountries:["UG","KE"],supportsBook:true,linkedSlips:i===0?12:0}));
const applications=books.map((b,i)=>({id:b.id,nickname:"Sample analyst "+i,status:"approved",submittedAt:"2026-12-21",
  profile:{publicIdentity:{publicId:"ZZ"+String(i).padStart(4,"0")}}}));
try {
 for (const colorScheme of phase==="before"?["light"]:["light","dark"]) {
  const page=await browser.newPage({colorScheme,timezoneId:"America/Los_Angeles",permissions:["clipboard-read","clipboard-write"]});
  const errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  page.setDefaultTimeout(6000);
  let role="guest", failPage=false;
  const windows=[], writes=[];
  books[0].logoUrl="/sample-logo.png";
  await page.route("**/sample-logo.png",route=>route.fulfill({contentType:"image/png",body:Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=","base64")}));

  await page.route("**/api/**",async route=>{
    const url=new URL(route.request().url()), path=url.pathname;
    const second=url.searchParams.get("page")==="2";
    if(path==="/api/best-slips"||path==="/api/tipster-slips"){
      windows.push([path,url.searchParams.get("start"),url.searchParams.get("end")]);
      return route.fulfill({json:{slips:[],day:url.searchParams.get("from"),leagues:[],
        statistics:{total:0,won:0,lost:0,pending:0,void:0,cancelled:0}}});
    }
    if(path.endsWith("/admin/bookmakers")){
      if(route.request().method()==="POST"){
        const data=route.request().headers()["content-type"]?.startsWith("multipart")?"upload":route.request().postDataJSON();
        writes.push(data);
        if(data.action==="save" && data.bookmaker.name==="Conflict")return route.fulfill({status:409,json:{message:"Duplicate name"}});
        return route.fulfill({json:{deactivated:data.id==="b0"}});
      }
      const q=url.searchParams.get("q");
      if(q==="late")await new Promise(resolve=>setTimeout(resolve,850));
      if(q)return route.fulfill({json:{items:q==="empty"?[]:[q==="late"?books[1]:books[0]],count:q==="empty"?0:1,hasMore:false}});
      if(second&&failPage){failPage=false;return route.fulfill({status:503,json:{message:"Temporary outage"}});}
    }
    const rows=(items)=>second?items.slice(19):items.slice(0,20);
    const json=path.endsWith("session")?{phone:role==="guest"?null:"test",administrator:role==="admin"}:
      path.endsWith("/options")?{items:[books.at(-1),...books.slice(0,-1)]}:
      path.includes("tipster-slips/")?{locked:false,canManageCodes:role==="tipster"||role==="admin",own:role==="tipster",
        codes:books.slice(0,2).map((item,i)=>({...item,code:"00Ab"+i})),selections:[{fixtureId:"example",line:3.5,fixtureStatus:"scheduled",selectionResult:"pending",score:null,competitionCountry:"UG",competition:"League",homeTeam:"One",awayTeam:"Two",kickoffAt:"2026-12-31T19:00:00Z",marketFamily:"team-goals",outcome:"home-under-3.5",oddsDecimal:"1.12"}]}:
      path.includes("tipsters")?{applications:rows(applications),total:22,hasMore:!second}:
      {items:rows(books),count:22,hasMore:!second,defaults:[{country:"UG",providerKey:"provider0",verified:true}]};
    return route.fulfill({json});
  });
  await page.goto(origin);
  const screen=async key=>{
    role=key;
    await page.getByRole("button",{name:key,exact:true}).first().click();
    await page.waitForTimeout(290);
  };
  for (const width of phase==="before"?[390]:phase==="interaction"?[]:[320,390,768,1024,1440]) {
    await page.setViewportSize({width,height:850});
    const capture=async key=>{
      await page.waitForTimeout(120);
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      console.log(width,colorScheme,key,overflow);
      if(width===390||width===1440)await page.screenshot({path:out+"/"+[phase,colorScheme,width,key].join("-")+".png"});
      if(phase!=="before")assert.ok(overflow<=1);
    };
    for(const key of ["guest","member","tipster","admin"]) {
      await screen(key);
      const controls=page.locator("[data-tipster-controls]").first();
      await controls.waitFor();
      await capture(key);
      if(phase==="before")continue;
      const heights=await controls.evaluate(el=>[...el.querySelectorAll("[data-slip-status],button,a")].map(n=>n.getBoundingClientRect().height).filter(Boolean));
      assert.ok(heights.length>=2 && Math.max(...heights)-Math.min(...heights)<1,JSON.stringify(heights));
      if(key==="member")await page.getByText("Copy Booking Codes",{exact:true}).first().waitFor();
      if(!["admin","tipster"].includes(key))continue;
      await page.getByText("Manage Booking Codes",{exact:true}).first().click();
      const dialog=page.getByRole("dialog");
      await dialog.locator("[data-code-manage]").first().waitFor();
      await capture(key+"-codes");
      await dialog.getByRole("button",{name:"Copy Alpha Sport booking code"}).click();
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),"00Ab0");
      await dialog.getByText("Cancel",{exact:true}).click();
      await page.locator("[data-slip-ai-copy]").first().click();
      const choices=dialog.locator("[aria-pressed]");
      await choices.first().waitFor();
      assert.match(await choices.first().innerText(),/Town Book/);
      await choices.nth(1).click();
      assert.match(await choices.first().innerText(),/Town Book/);
      await capture(key+"-choice");
      if(width===390){
        const filter=dialog.locator("input").first();
        await filter.fill("Alpha");
        assert.equal(await choices.count(),1);
        await filter.fill("");
        assert.match(await choices.first().innerText(),/Town Book/);
        await dialog.getByRole("button",{name:"Copy Slip",exact:true}).click();
        await dialog.waitFor({state:"hidden"});
        assert.equal(JSON.parse(await page.evaluate(()=>navigator.clipboard.readText())).bookmaker,"provider0");
        await page.locator("[data-slip-ai-copy]").first().click();
        await choices.first().waitFor();
        assert.equal(await choices.nth(1).getAttribute("aria-pressed"),"true");
      }
      await dialog.getByText("Cancel",{exact:true}).click();
      if(width===390&&key==="admin"){
        await page.evaluate(()=>{
          Object.defineProperty(navigator,"clipboard",{value:undefined,configurable:true});
          document.execCommand=()=>false;
        });
        await page.getByText("Manage Booking Codes",{exact:true}).first().click();
        await dialog.getByRole("button",{name:"Copy Alpha Sport booking code"}).click();
        await dialog.getByText("Copy failed").waitFor();
        await dialog.getByText("Cancel",{exact:true}).click();
        await page.evaluate(()=>{delete navigator.clipboard;delete document.execCommand;});
      }
    }
    for(const key of ["directory","bookmakers"]){
      failPage=width===390&&key==="bookmakers";
      await screen(key);
      const list=page.locator("[data-record-list-scroll]").first();
      await list.locator("li").first().waitFor();
      await capture(key);
      if(phase==="before")continue;
      if(key==="directory")await list.getByRole("checkbox").first().check();
      await list.locator("li").last().scrollIntoViewIfNeeded();
      await list.evaluate(el=>{el.scrollTop=el.scrollHeight;window.scrollTo(0,document.body.scrollHeight);});
      await page.waitForFunction(()=>document.querySelectorAll("[data-record-list-scroll] li button[aria-label]").length===22);
      if(key==="directory"){assert.ok(await list.getByRole("checkbox").first().isChecked());continue;}
      assert.equal(failPage,false);
      if(width===390){
        const filter=page.locator("input").first();
        await filter.fill("late");
        await page.waitForTimeout(240);
        await filter.fill("empty");
        await list.getByText("No bookmakers found.").waitFor();
        await page.waitForTimeout(900);
        assert.equal(await list.locator("button").count(),0);
        await filter.fill("");
      }
      await list.getByRole("button",{name:"Alpha Sport",exact:true}).click();
      await page.getByText("Disable for Uganda",{exact:true}).waitFor();
      await capture("details");
      for(const label of ["Edit","Delete or Deactivate"]){
        await page.getByRole("button",{name:label,exact:true}).first().click();
        await page.getByRole("dialog").waitFor();
        await capture(label.split(" ")[0]);
        await page.getByRole("dialog").getByText("Cancel",{exact:true}).click();
      }
      if(width===390){
        const dialog=page.getByRole("dialog"), button=name=>page.getByRole("button",{name,exact:true}).first();
        const currentWrites=writes.length;
        const country=page.locator("select").first();
        await country.selectOption("KE");
        await button("Set as default for Kenya").click();
        await page.getByText("Country default saved.").waitFor();
        assert.deepEqual(writes.at(-1),{action:"default",id:"b0",country:"KE",enabled:true});
        const edit=async()=>{await button("Edit").click();await dialog.waitFor();};
        await edit();
        const input=dialog.locator('input[type=file]');
        await input.setInputFiles({name:"example.png",mimeType:"image/png",buffer:await page.screenshot()});
        await dialog.locator('img[src^="blob:"]').waitFor();
        await button("Cancel").click();
        await edit();
        assert.equal(await input.inputValue(),"");
        assert.equal(writes.length,currentWrites+1);
        await dialog.locator('[name=name]').fill("Conflict");
        await button("Save").click();
        await dialog.getByText("Duplicate name").waitFor();
        await dialog.locator('[name=name]').fill("Alpha Sport");
        await dialog.locator('[name=clearLogo]').check();
        await button("Save").click();
        await dialog.waitFor({state:"hidden"});
        assert.equal(writes.at(-1).clearLogo,true);
        assert.equal(writes.at(-1).bookmaker.active,true);
        await edit();
        await button("Save").click();
        await dialog.waitFor({state:"hidden"});
        assert.equal(writes.at(-1).clearLogo,false);
        await edit();
        await input.setInputFiles({name:"example.png",mimeType:"image/png",buffer:await page.screenshot()});
        await button("Save").click();
        await dialog.waitFor({state:"hidden"});
        assert.equal(writes.at(-1),"upload");
        for(const [id,label] of [["b0","Deactivate"],["b1","Delete"]]){
          await button("Delete or Deactivate").click();
          const prior=writes.length;
          await button(label).click();
          await dialog.locator("[name=reason]").fill("Disposable");
          await dialog.locator("[name=confirmation]").fill("delete");
          await button(label).click();
          assert.equal(writes.length,prior);
          await dialog.locator("[name=confirmation]").fill("DELETE");
          await button(label).click();
          await dialog.waitFor({state:"hidden"});
          assert.deepEqual(writes.at(-1),{action:"remove",id,reason:"Disposable",confirmation:"DELETE"});
          if(id==="b0"){
            await button("Bookmakers").click();
            await list.getByRole("button",{name:"Club 1",exact:true}).click();
          }
        }
      }
    }
  }
  if(phase!=="before"){
    for (const width of [320,1440]) {
      await page.setViewportSize({width,height:640});
      await screen("guest");
      assert.equal(await page.getByRole("button",{name:"Expand slip"}).count(),0);
      await screen("member");
      const toggle=page.getByRole("button",{name:"Expand slip"}).first();
      await toggle.focus();
      await page.keyboard.press("Enter");
      await page.locator("[data-slip-selections]").first().waitFor();
      await page.getByRole("button",{name:"Collapse slip"}).first().click();
      await page.locator("[data-slip-selections]").first().waitFor({state:"hidden"});
      await screen("tipster");
      const manage=page.getByText("Manage Booking Codes",{exact:true}).first();
      await manage.focus();
      await page.keyboard.press("Enter");
      const dialog=page.getByRole("dialog");
      await dialog.locator("[data-code-manage]").first().waitFor();
      await page.evaluate(()=>{document.documentElement.style.fontSize="125%";});
      await page.setViewportSize({width,height:380});
      await page.waitForTimeout(160);
      await page.screenshot({path:out+"/large-"+colorScheme+"-"+width+".png"});
      const bounds=await dialog.evaluate(el=>[el.scrollWidth-el.clientWidth,el.getBoundingClientRect().bottom-innerHeight]);
      assert.ok(bounds.every(delta=>delta<=1),JSON.stringify(bounds));
      await page.keyboard.press("Escape");
      await dialog.waitFor({state:"hidden"});
      await page.evaluate(()=>{document.documentElement.style.fontSize="";});
      console.log("Keyboard and reduced viewport",width,colorScheme);
    }
    await page.clock.setFixedTime(new Date("2026-12-31T21:00:00Z"));
    await screen("feed");
    const resume=async instant=>{
      await page.clock.setFixedTime(new Date(instant));
      await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
      await page.waitForTimeout(320);
    };
    await resume("2026-12-31T23:59:59.999Z");
    await resume("2027-01-01T00:00:00Z");
    for(const path of ["/api/tipster-slips","/api/best-slips"]){
      const calls=windows.filter(([p])=>p===path);
      assert.ok(calls.length>=3,JSON.stringify(windows));
      for(const call of calls.slice(0,-1))assert.deepEqual(call,[path,"2026-12-31T03:00","2027-01-01T02:59"]);
      assert.deepEqual(calls.at(-1),[path,"2027-01-01T03:00","2027-01-02T02:59"]);
    }
  }
  assert.deepEqual(errors,[]);
  await page.close();
 }
}catch(error){
  await browser.contexts().at(-1)?.pages()[0]?.screenshot({path:out+"/failure.png"});
  throw error;
}finally{await browser.close();}

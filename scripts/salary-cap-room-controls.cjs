// Exercise visible real controls in synthetic private rooms. Never send an
// invitation, trigger a provider call, or invoke a destructive import.
const assert=require('node:assert/strict')
module.exports=async function roomControls({page,sport,season,click,dismissNotices,room}){
  const id=k=>page.getByTestId(k).filter({visible:true}).first()
  const seen=new Set()
  const use=async k=>{
    if(!await id(k).isVisible() || !await id(k).isEnabled()) return false
    await click(k)
    seen.add(k)
    return true
  }
  const patch=async change=>{
    const [res]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/draft/settings')&&r.request().method()==='PATCH',{timeout:8500}),
      change()
    ])
    const body=await res.json()
    assert.ok(res.ok(), 'settings '+res.status()+' '+body.error)
    for(const [key,value] of Object.entries(res.request().postDataJSON()))
      assert.deepEqual(body.draftUISettings[key],value,'unsaved '+key)
  }
  const board=async()=>{
    if(await use('draft-board-toggle-view-mode')) {
      await use('draft-board-next-round')
      await use('draft-board-prev-round')
      const round=id('draft-board-round-selector')
      if(await round.isVisible()){
        for(const option of await round.locator('option').all()) await round.selectOption(await option.getAttribute('value'))
        await round.selectOption('1')
      }
      await use('draft-board-toggle-view-mode')
    }
    if(await use('draft-board-open-trade-history')) await click('pick-trade-history-modal-close')
  }
  const panes=async prefix=>{
    for(const tab of ['players','teams','roster','queue','helper','chimmy','ai','chat','board']) {
      if(!await use(prefix+tab)) continue
      if(tab==='queue'){
        const search=id('draft-queue-search')
        if(await search.isVisible()){await search.fill('Test');await search.fill('')}
        const sort=id('draft-queue-sort')
        if(await sort.isVisible()) for(const value of ['adp','rank','name','queue']) await sort.selectOption(value)
        for(const pill of await page.locator('button[data-testid^="draft-queue-position-pill-"]:visible').all())
          if(await pill.isEnabled()) await pill.click({timeout:3500})
      }
      if(tab==='chat'){
        await use('draft-chat-view-league')
        await use('draft-chat-view-draft')
        for(const filter of ['picks','messages','all']) await use('draft-chat-filter-'+filter)
        const input=id('draft-chat-input')
        if(await input.isVisible() && await input.isEditable()){
          await input.fill('QA private room '+sport+' '+season)
          await input.fill('')
        }
      }
      if(tab==='board') await board()
      if(tab==='players'){
        const search=id('draft-player-search-input')
        if(await search.isVisible()){await search.fill('Test');await search.fill('')}
        for(const option of await id('draft-position-filter').getByRole('radio').all())
          if(await option.isVisible() && await option.isEnabled()) await option.click({timeout:3500})
      }
    }
  }
  for(const mobile of [false,true]){
    const label=mobile?'phone':'desktop'
    seen.clear()
    page.setDefaultTimeout(7000)
    let stage='menu'
    try {
      await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:900})
      await dismissNotices()
      await click('draft-topbar-menu-toggle')
      await click('draft-topbar-open-settings')
      stage='jump links'
      const links=page.locator('button[data-testid^="draft-commissioner-jump-"]:visible')
      for(const link of await links.all()) await use(await link.getAttribute('data-testid'))
      stage='rules'
      for(const sw of await page.locator('button[data-testid^="draft-commissioner-toggle-"]:visible').all()){
        const key=await sw.getAttribute('data-testid')
        if(!await sw.isEnabled())continue
        stage=key
        const prior=await sw.getAttribute('aria-checked')
        for(let i=0;i<2;i++){
          await patch(()=>click(key))
          await page.waitForFunction(([key,state])=>{
            const btn=document.querySelector('[data-testid="'+key+'"]')
            return btn && !btn.disabled && btn.getAttribute('aria-checked')===state
          },[key,i?prior:String(prior!=='true')],{timeout:5000})
        }
        seen.add(key)
      }
      stage='draft settings'
      await click('draft-commissioner-open-draft-settings')
      const modal=id('draft-room-settings-modal')
      const boxes=modal.getByRole('checkbox')
      await boxes.first().waitFor({timeout:10000})
      for(const box of await boxes.all()){
        const before=await box.isChecked()
        await box.click({timeout:5000})
        assert.notEqual(await box.isChecked(),before)
        await box.click({timeout:5000})
        assert.equal(await box.isChecked(),before)
      }
      for (const select of await modal.locator('select').all()){
        const prior=await select.inputValue()
        for(const opt of await select.locator('option').all()) await select.selectOption(await opt.getAttribute('value'))
        await select.selectOption(prior)
      }
      const setting=modal.getByRole('checkbox',{name:/Traded pick color tint/})
      for(let i=0;i<2;i++){
        await setting.click({timeout:5000})
        await patch(()=>click('draft-room-settings-save'))
        await page.waitForFunction(()=>{
          const save=document.querySelector('[data-testid="draft-room-settings-save"]')
          return save?.disabled && save.textContent.includes('Save changes')
        })
      }
      console.log('CAP_ROOM',sport,season,label,'preferences',await boxes.count(),seen.size)
      await modal.getByRole('button',{name:'Close draft settings'}).click({timeout:5000})
      stage='panels'
      if(mobile) await panes('draft-mobile-tab-')
      else {
        await board()
        await panes('draft-right-dock-tab-')
        await panes('draft-bottom-tab-')
      }
      console.log('CAP_ROOM',sport,season,label,'PASS',seen.size)
    } catch(e) {
      process.exitCode=1
      console.log('CAP_ROOM',sport,season,label,'FAIL',stage,e.message.split('\n')[0].slice(0,110))
      await page.keyboard.press('Escape')
      for(const key of ['draft-commissioner-close','pick-trade-history-modal-close'])
        if(await id(key).isVisible()) await id(key).click({timeout:1800}).catch(()=>{})
    }
  }
}

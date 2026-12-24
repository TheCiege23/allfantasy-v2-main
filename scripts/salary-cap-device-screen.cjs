// Executed inside Chromium preflight and BrowserStack WebDriver sessions.
// Keep related form edits in one trip to avoid paying for driver latency.
async function screen(stage,input){
  let step=stage
  const sleep=ms=>new Promise(r=>setTimeout(r,ms))
  const visible=e=>e&&e.getClientRects().length
  const all=(s,root=document)=>Array.from(root.querySelectorAll(s)).filter(visible)
  const id=k=>all('[data-testid="'+k+'"]')[0]
  const check=(v,m)=>{if(!v)throw Error(m)}
  const wait=async(fn,label)=>{
    step=label
    for(let i=0;i<95;i++){
      const result=fn()
      if(result)return result
      await sleep(100)
    }
    throw Error('timeout')
  }
  const ready=k=>wait(()=>{const e=id(k);return e&&!e.disabled&&e},k)
  const press=async e=>{e.scrollIntoView({block:'center',behavior:'instant'});e.click();await sleep(35)}
  const click=async k=>press(await ready(k))
  const fill=async(e,v)=>{
    check(e,'missing input')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,v)
    for(const type of e.tagName==='SELECT'?['change']:['input','change'])e.dispatchEvent(new Event(type,{bubbles:true}))
    await sleep(65)
    check(e.value===v,'value rejected '+e.value)
  }
  const dismiss=async()=>{
    for(const key of ['draft-intro-skip','draft-youre-up-dismiss'])if(id(key))await press(id(key))
  }
  const target=async k=>{
    let block=''
    for(let i=0;i<24;i++){
      await dismiss()
      const el=await ready(k)
      el.scrollIntoView({block:'center',behavior:'instant'})
      await sleep(100)
      const rect=el.getBoundingClientRect()
      const top=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)
      if(el.isConnected&&!el.disabled&&el.contains(top))return {button:el}
      block=top?.closest('[data-testid]')?.dataset.testid||top?.className?.toString()?.slice(0,42)
    }
    throw Error('blocked by '+block)
  }
  const menu=async()=>{
    await ready('draft-topbar-menu-toggle')
    await dismiss()
    if(!id('draft-topbar-open-settings'))await click('draft-topbar-menu-toggle')
  }
  try{
    if(stage.startsWith('os-')||stage.startsWith('chat-')){
      const fit=()=>check(document.documentElement.scrollWidth<=innerWidth+2,'horizontal overflow '+innerWidth+'/'+document.documentElement.scrollWidth)
      if(stage==='os-gateway'){
        const select=await wait(()=>all('select').find(e=>[...e.options].some(o=>o.value===input.rows[0].leagueId)),'league picker')
        for(const row of input.rows){
          await fill(select,row.leagueId)
          await wait(()=>all('a').some(a=>a.pathname==='/league/'+row.leagueId&&a.textContent.includes('QA '+row.sport)),'gateway '+row.sport)
        }
        await fill(select,'all')
        await wait(()=>all('a').some(a=>a.pathname==='/manager-hub'),'hub')
        fit()
        return {options:select.options.length}
      }
      if(stage==='os-executive'){
        const h=await wait(()=>all('h1')[0],'executive heading')
        return {disabled:h.textContent.includes('Executive data source not enabled here')}
      }
      if(stage==='os-hub'){
        for(const key of ['platform-os-workspace','manager-executive-workspace','waiver-os-workspace','draft-os-workspace']){
          await wait(()=>id(key)&&id(key).innerText.length>0,key)
        }
        check(!id('manager-command-center-error'),'dashboard error')
        for(const r of input.rows){
          const item=await ready('manager-league-switcher-item-'+r.leagueId)
          check(item.pathname==='/league/'+r.leagueId&&item.textContent.includes('QA '+r.sport),'league switcher '+r.sport)
        }
        fit()
        return target('manager-league-switcher-item-'+input.row.leagueId)
      }
      if(stage==='os-landing'){
        await wait(()=>location.pathname==='/league/'+input.row.leagueId&&document.body.innerText.includes('QA '+input.row.sport),'scoped home')
        fit()
        return {ok:true}
      }
      if(stage==='chat-send'){
        const composer=await wait(()=>all('textarea[aria-label="Message"]')[0],'composer')
        await wait(()=>document.querySelector('select[aria-label="League scope"]')?.value===input.row.leagueId,'selected '+input.row.sport)
        await sleep(400)
        await fill(composer,input.message)
        const send=await wait(()=>all('button[aria-label="Send to Chimmy"]').find(b=>!b.disabled),'enabled send')
        fit()
        send.scrollIntoView({block:'center'})
        await sleep(120)
        return {button:send}
      }
      if(stage==='chat-result'){
        let unlocked=false
        const started=Date.now()
        while(Date.now()-started<53500){
          const turn=all('.af-cm-turn[data-role="chimmy"]').at(-1)
          const answer=turn?.querySelector('.af-cm-rich')
          const unlock=turn?.querySelector('[data-testid="chimmy-analysis-preview"] button')
          if(unlock&&!unlocked&&!unlock.disabled){
            check(/included answer|Unlock extra detail/i.test(unlock.innerText),'unexpected confirmation')
            unlocked=true
            await press(unlock)
          }
          if(answer&&visible(answer)&&answer.innerText.length>25&&turn.querySelector('[data-testid="chimmy-answer-foot"]')&&all('.af-cm-turn[data-role="you"]').some(t=>t.innerText.includes(input.message))){
            fit()
            answer.scrollIntoView({block:'center'})
            return {text:answer.innerText,unlocked}
          }
          await sleep(200)
        }
        throw Error('answer timeout '+(document.querySelector('[role=alert],.af-cm-error')?.textContent||'').slice(0,60))
      }
    }
    if(stage==='live'){
      const result=await fetch('/api/chat/chimmy',{method:'POST'})
      const reply=await result.text()
      check(result.ok&&reply.includes('315')&&reply.length>30,'unverified live response')
      return {length:reply.length}
    }
    if(stage==='create'){
      await ready('quick-create-new')
      // The server paints the welcome step before the client is interactive.
      // Only this local, non-submitting transition can be repeated.
      for(let i=0;i<8&&id('quick-create-new');i++){
        await sleep(500)
        if(id('quick-create-new'))await click('quick-create-new')
      }
      await click('quick-create-sport-'+input.sport)
      await click('quick-create-more')
      await click('quick-create-format-salary_cap')
      await fill(await ready('g30-league-name'),input.name)
      await click('g30-team-count-decrease')
      await click('g30-team-count-increase')
      await fill(await ready('g30-team-count'),'8')
      await click('g30-privacy-public')
      await click('g30-privacy-private')
      await click('g30-next')
      await ready('g30-draft-step')
      check((await ready('g31-draft-type-auction')).getAttribute('aria-pressed')==='true','auction default')
      for(const tile of all('button[data-testid^="g31-draft-type-"]'))if(!tile.disabled)await press(tile)
      await click('g31-draft-type-auction')
      const rule=text=>all('fieldset label').find(l=>l.textContent.includes(text))?.querySelector('input')
      await fill(await wait(()=>rule('Team salary cap'),'cap'),'300')
      await fill(await wait(()=>rule('Reserve for after'),'reserve'),'30')
      const tag=await wait(()=>rule('Allow franchise tags'),'tag')
      if(!tag.checked)await press(tag)
      if(id('g30-te-premium-toggle')){
        const toggle=id('g30-te-premium-toggle')
        const before=toggle.checked
        if(!before)await press(toggle)
        for(const opt of all('[data-testid^="g30-te-premium-option-"]'))await press(opt)
        await click('g30-te-premium-custom')
        await fill(await ready('g30-te-premium-custom-input'),'0.5')
        if(!before)await press(toggle)
      }
      const scoring=id('g30-scoring-preset')
      if(scoring&&scoring.options){
        const orig=scoring.value
        for(const option of Array.from(scoring.options))if(!option.disabled)await fill(scoring,option.value)
        await fill(scoring,orig)
      }
      await click('g30-draft-schedule-now')
      await fill(await ready('g30-draft-date'),new Date(Date.now()+30*86400000).toISOString().slice(0,10))
      await fill(await ready('g30-draft-time'),'19:00')
      await fill(await ready('g30-timezone'),'America/New_York')
      await click('g30-draft-schedule-later')
      await click('g30-back')
      await click('g30-next')
      await click('g30-next')
      for(const k of ['sport','format','teams','draft']){
        await click('g30-review-edit-'+k)
        await click('g30-step-review')
      }
      return await target('g30-create-league-submit')
    }
    if(stage==='bid'){
      await ready('draft-topbar-menu-toggle')
      await sleep(1000)
      await dismiss()
      if(id('draft-mobile-tab-board'))await click('draft-mobile-tab-board')
      await wait(()=>id('auction-bid-input')||id('auction-dock-custom'),'auction controls')
      const dock=!id('auction-bid-input')
      if(dock){
        await click('auction-dock-custom')
        await sleep(450)
        if(id('auction-dock-custom'))await click('auction-dock-custom')
        const field=await ready('auction-dock-custom-input')
        field.blur()
        await sleep(350)
      }
      const amount=await ready(dock?'auction-dock-custom-input':'auction-bid-input')
      const send=dock?'auction-dock-custom-send':'auction-bid-button'
      await fill(amount,'999')
      if(!dock)await wait(()=>id('auction-bid-over-max'),'cap warning')
      await wait(()=>id(send)?.disabled,'overage block')
      await fill(amount,'12.5')
      await wait(()=>id(send)?.disabled,'fraction block')
      await fill(amount,'12')
      const years=all('button',await ready('contract-years-picker')).find(b=>/\b3\b/.test(b.textContent))
      await press(years)
      await wait(()=>years.getAttribute('aria-pressed')==='true','three-year selection')
      if(dock){amount.blur();return await target(send)}
      await click('auction-bid-plus')
      check(amount.value==='13','plus')
      await click('auction-bid-minus')
      check(amount.value==='12','minus')
      await dismiss()
      return await target('auction-bid-button')
    }
    if(stage==='pause'){
      await ready('draft-topbar-menu-toggle')
      await sleep(800)
      await dismiss()
      await menu()
      const mute=await ready('draft-topbar-timer-mute-toggle')
      const before=mute.getAttribute('aria-pressed')
      await press(mute)
      const muteState=async()=>{
        if(!id('draft-topbar-timer-mute-toggle'))await menu()
        return (await ready('draft-topbar-timer-mute-toggle')).getAttribute('aria-pressed')
      }
      check(await muteState()!==before,'mute')
      await click('draft-topbar-timer-mute-toggle')
      check(await muteState()===before,'restore mute')
      await dismiss()
      await click('draft-topbar-open-settings')
      return await target('draft-commissioner-pause')
    }
    if(stage==='resume')return await target('draft-commissioner-resume')
    if(stage==='timer'){
      await ready('draft-commissioner-pause')
      // Wait for resume to finish refreshing the session before editing the clock.
      await sleep(700)
      const preset=await ready('draft-commissioner-timer-preset')
      await fill(preset,'120s')
      await sleep(200)
      check(id('draft-commissioner-timer-preset').value==='120s','clock selection reverted')
      return await target('draft-commissioner-set-timer')
    }
    if(stage==='reset')return await target('draft-commissioner-reset-timer')
    if(stage==='panels'){
      await ready('draft-commissioner-reset-timer')
      const switches=all('button[data-testid^="draft-commissioner-toggle-"]').filter(b=>!b.disabled)
      for(const sw of switches){
        const k=sw.dataset.testid
        const old=(await ready(k)).getAttribute('aria-checked')
        for(const state of [String(old!=='true'),old]){
          const current=await ready(k)
          current.scrollIntoView({block:'center',behavior:'instant'})
          await sleep(55)
          await click(k)
          await wait(()=>id(k)&&!id(k).disabled&&id(k).getAttribute('aria-checked')===state,k+' expected '+state)
        }
      }
      await click('draft-commissioner-open-draft-settings')
      const modal=await ready('draft-room-settings-modal')
      const boxes=await wait(()=>{const b=all('input[type=checkbox]',modal);return b.length&&b},'preferences')
      for(const box of boxes){
        if(box.disabled)continue
        const orig=box.checked
        await press(box)
        check(orig!==box.checked,'checkbox')
        await press(box)
        check(orig===box.checked,'restore')
      }
      for(const select of all('select',modal)){
        if(select.disabled)continue
        const orig=select.value
        for(const opt of Array.from(select.options))if(!opt.disabled)await fill(select,opt.value)
        await fill(select,orig)
      }
      await press(modal.querySelector('[aria-label="Close draft settings"]'))
      if(id('draft-commissioner-close'))await click('draft-commissioner-close')
      await dismiss()
      const tabs=[]
      for(const prefix of ['draft-mobile-tab-','draft-right-dock-tab-','draft-bottom-tab-']){
        for(const tab of ['players','queue','roster','teams','chat','board']){
          const k=prefix+tab
          if(!id(k)||id(k).disabled)continue
          await click(k)
          tabs.push(k)
          for(const field of ['draft-queue-search','draft-player-search-input']){
            if(!id(field))continue
            await fill(id(field),'Test')
            await fill(id(field),'')
          }
          if(tab==='chat')for(const filter of ['picks','messages','all']){
            if(id('draft-chat-filter-'+filter))await click('draft-chat-filter-'+filter)
          }
        }
      }
      if(id('draft-board-toggle-view-mode')){
        await click('draft-board-toggle-view-mode')
        for(const k of ['draft-board-next-round','draft-board-prev-round'])if(id(k)&&!id(k).disabled)await click(k)
        await click('draft-board-toggle-view-mode')
      }
      return {switches:switches.length,boxes:boxes.length,tabs:tabs.length}
    }
  }catch(e){
    return {failure:step+' '+e.message.slice(0,90),controls:all('[data-testid]').slice(-6).map(e=>e.dataset.testid)}
  }
}
module.exports=screen

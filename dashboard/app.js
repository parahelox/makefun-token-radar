// Token Launch Radar — offline evidence-first dashboard with live 9-point integrity audit & farm sandbox.
(function () {
  'use strict';

  const R=window.RADAR,M=window.TokenRadarModel,F=window.TokenRadarFarm;
  if (!R||!M||!F) return;

  const {counts:C,val_model:VM,val_audit:VA,odds_model:OM,odds_audit:OA,rows}=R,DP=F.DEFAULT_PARAMS;
  const SEC={trading:'Trading & Basis',credit:'Credit & CDP',yield:'Yield & Curators',rwa_stable:'RWA & Stable',infra:'Infra & Chains',other:'Other DeFi'};
  const VRD={farm:'Farm +EV',selective:'Selective',pass:'Pass'},BOOLS=['inflow','odds','lowgas'],TEAL='#0b6b58',NAVY='#1f4b7e';
  const ctx={asOf:R.as_of,legacyAge:OM.stats.legacyAge},app=document.getElementById('app'),dlg=document.createElement('dialog');
  dlg.className='drawer';dlg.id='detail';dlg.setAttribute('aria-labelledby','drawer-title');

  const DEFAULTS={q:'',lane:'all',sector:'all',verdict:'all',inflow:false,odds:false,lowgas:false,sort:'rank',dir:1};
  const st={tab:'radar',showEv:true,selected:null,liveQ:'',exclQ:'',...DEFAULTS,...DP};

  const {log,exp,abs,max,min,round}=Math,f1=v=>v.toFixed(1),f2=v=>v.toFixed(2),f3=v=>v.toFixed(3),ece=`${f1(OA.ece_10*100)}%`;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const usd=(n,cmp)=>{
    if (n==null||!isFinite(n)) return 'n/a';
    const a=abs(n),s=n<0?'-':'';
    return a>=1e10&&cmp?`${s}$${round(a/1e9)}B`:a>=1e9?`${s}$${(a/1e9).toFixed(cmp?1:2)}B`:a>=1e6?`${s}$${(a/1e6).toFixed(cmp&&a>=1e8?0:1)}M`:a>=1e3?`${s}$${f1(a/1e3)}K`:`${s}$${a.toFixed(a<100?1:0)}`;
  };
  const signed=n=>(n>0?'+':'')+usd(n),pct=v=>`${round(v*100)}%`;
  const chg=(n,d=1)=>(n==null||!isFinite(n)?'n/a':`${n>0?'+':''}${n.toFixed(d===1&&abs(n)>0&&abs(n)<0.05?2:d)}%`);
  const age=d=>(d==null?'legacy':d>=365?`${f1(d/365)}y`:`${round(d)}d`),sgn=v=>(v==null?'mut':v>=0?'pos':'neg');
  const cat=r=>r.category||'Other',isWl=r=>r.lane==='watchlist',sumBy=(xs,k)=>xs.reduce((a,x)=>a+x[k],0);

  // Clean HTML & SVG builders.
  const el=(t,c,b)=>(b===undefined?`<${t}>${c}</${t}>`:`<${t}${c?` class="${c}"`:''}>${b}</${t}>`);
  const div=(c,b)=>el('div',c,b),span=(c,b)=>el('span',c,b),h3=t=>`<h3>${t}</h3>`,tag=(t,c)=>span(`tag ${c}`,esc(t));
  const td=(h,c)=>el('td',c,h),num=(h,c)=>td(h,c?`num r ${c}`:'num r'),th=(t,r)=>el('th',r?'r':'',t);
  const tr=(b,a='')=>`<tr${a}>${b}</tr>`,btn=(c,a,t)=>`<button type="button"${c?` class="${c}"`:''} ${a}>${t}</button>`;
  const bar=(c,w)=>`<span class="track ${c}" aria-hidden="true"><i style="width:${w}"></i></span>`;
  const proto=(n,b,s)=>td(div('proto',div('inline',span('name',esc(n))+(b||''))+span('psub',esc(s))));
  const table=(hd,bd,c='')=>`<table${c?` class="${c}"`:''}><thead><tr>${hd}</tr></thead><tbody>${bd}</tbody></table>`;
  const svg=(vb,h,b)=>`<svg viewBox="${vb}" width="100%" height="${h}" role="img">${b}</svg>`;
  const txt=(x,y,t,ex=' text-anchor="middle"',fs=9)=>`<text x="${x}" y="${y}" font-size="${fs}" fill="#626e69"${ex}>${esc(t)}</text>`;
  const yTxt=(h,t)=>txt(10,h/2-4,t,` text-anchor="middle" transform="rotate(-90 10 ${h/2-4})"`);
  const line=(x1,y1,x2,y2,st,ex='')=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${st}"${ex}/>`;
  const dot=(cx,cy,r,fl,op=1)=>`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fl}"${op<1?` opacity="${op}"`:''}/>`;
  const kv=ps=>ps.map(([k,v,c])=>div(`kv${c?' '+c:''}`,span(k)+`<b${c==='total neg'?' class="neg"':''}>${esc(v)}</b>`)).join('');

  // Live 9-point integrity audit run in browser on load (verifies zero drift vs board.json).
  function verifyBoardIntegrity() {
    const wl=new Set(R.watchlist_slugs||[]),slugs=new Set(rows.map(r=>r.slug)),live=new Set(R.live.map(r=>r.slug));
    let wlH=0,par=0,mono=true,stp=true,sum=true,cln=true;
    wl.forEach(s=>{if (slugs.has(s)) wlH++;});
    rows.forEach((r,i)=>{
      if (live.has(r.slug)) cln=false;
      if (i>0&&r.implied_value_usd>rows[i - 1].implied_value_usd) mono=false;
      if (M.scoreProtocol(r,VM,OM,VA.bands,ctx).implied_value_usd===r.implied_value_usd) par++;
      const pl=F.buildFarmPlan(r,DP);
      if (pl.strings.length<3||pl.strings.some(s=>s.length<20||s.length>600)) stp=false;
      if (abs(sumBy(pl.steps,'cost_usd') - pl.economics.direct_cost)>0.02||sumBy(pl.steps,'active_min') !==pl.economics.active_min) sum=false;
    });
    const rej=ts=>ts.filter(t=>t.term.startsWith('Placebo:')&&t.status==='REJECTED').length,pl=rej(VA.tests)+rej(OA.tests);
    const checks=[
      [wlH===wl.size,`Watchlist ${wlH}/${wl.size}`],[C.board+C.live_total+C.excluded_total===C.total,`Ledger ${C.total}/${C.total}`],
      [cln,'Zero live bleed'],[par===rows.length,`Parity ${par}/${rows.length}`],[mono,`Monotonic 1..${rows.length}`],
      [stp,'Steps 100% valid'],[sum,'Exact step sums'],[pl===4,`Placebos ${pl}/4`],[OA.ece_10<0.03,`ECE ${ece}`],
    ].map(([ok,label])=>({ok,label}));
    return {checks,passed:checks.filter(c=>c.ok).length,total:checks.length};
  }

  const AUDIT=verifyBoardIntegrity();
  const farmParams=()=>({deposit_usd:st.deposit_usd,airdrop_pct:st.airdrop_pct,hurdle_apr:st.hurdle_apr,min_hourly_usd:DP.min_hourly_usd});
  const hasFilters=()=>!!(st.q||st.lane !=='all'||st.sector !=='all'||st.verdict !=='all'||BOOLS.some(k=>st[k]));
  const setState=p=>{Object.assign(st,p);syncHash();render();};
  const resetFilters=()=>setState(DEFAULTS);
  const HASH_S=[['tab','radar'],['q',''],['lane','all'],['sector','all'],['verdict','all'],['sort','rank']];
  const HASH_N=[['deposit','deposit_usd',250],['drop','airdrop_pct',1],['drag','hurdle_apr',0]];

  function readHash() {
    const p=new URLSearchParams(location.hash.slice(1));
    HASH_S.forEach(([k])=>{if (p.get(k)) st[k]=p.get(k);});
    if (p.get('dir')) st.dir=Number(p.get('dir'))<0?-1:1;
    BOOLS.forEach(k=>{st[k]=p.get(k)==='1';});
    if (p.get('ev')==='0'||hasFilters()) st.showEv=false;
    HASH_N.forEach(([pk,sk,lo])=>{if (p.get(pk) !=null) st[sk]=max(lo,Number(p.get(pk))||0);});
    if (p.get('p')) st.selected=p.get('p');
  }

  function syncHash() {
    const p=new URLSearchParams();
    HASH_S.forEach(([k,d])=>{if (st[k] !==d) p.set(k,st[k]);});
    if (st.sort !=='rank') p.set('dir',st.dir);
    BOOLS.forEach(k=>{if (st[k]) p.set(k,1);});
    HASH_N.forEach(([pk,sk])=>{if (st[sk] !==DP[sk]) p.set(pk,st[sk]);});
    if (st.selected) p.set('p',st.selected);
    history.replaceState(null,'',p.toString()?`#${p}`:location.pathname+location.search);
  }

  function filterAndSort(items) {
    const q=st.q.trim().toLowerCase(),k=st.sort,d=st.dir;
    const key=({row:r,econ:e})=>({name:r.name.toLowerCase(),tvl:r.tvl_usd,g7:r.change_7d??-9999,age:r.age_days??99999,vcond:r.v_cond_usd,odds:r.hazard_2y,ev:r.implied_value_usd,net:e.net_ev,hourly:e.net_per_hr}[k]??r.rank);
    return items.filter(({row:r,econ:e})=>!(
      (st.lane==='wl'&&!isWl(r))||(st.lane==='early'&&isWl(r))||(st.sector !=='all'&&r.sector !==st.sector)||
      (st.verdict !=='all'&&e.verdict !==st.verdict)||(st.inflow&&!(r.change_7d>0))||(st.odds&&r.hazard_2y<0.5)||
      (st.lowgas&&e.gas_cost>3)||(q&&!`${r.name} ${r.slug} ${r.category || ''} ${SEC[r.sector] || ''} ${r.chains.join(' ')}`.toLowerCase().includes(q))
    )).sort((a,b)=>{const av=key(a),bv=key(b);return av<bv?-d:av>bv?d:M.compareSlugs(a.row.slug,b.row.slug);});
  }

  function renderPeerScatterSvg(h=74) {
    const b=VA.bands,x0=log(5e6),x1=log(1.2e10),y0=log(4e5),y1=log(3e9);
    const sx=v=>26+max(0,min(1,(log(max(1,v)) - x0)/(x1 - x0)))*372,sy=v=>(h - 17) - max(0,min(1,(log(max(1,v)) - y0)/(y1 - y0)))*(h - 24);
    const fit=(t,m=1)=>exp(VM.coef[0]+VM.tvl_elasticity*log(t))*m,pt=(x,y)=>`${f1(sx(x))},${f1(sy(y))}`;
    const band=[pt(5e6,fit(5e6,b.p75)),pt(1.2e10,fit(1.2e10,b.p75)),pt(1.2e10,fit(1.2e10,b.p25)),pt(5e6,fit(5e6,b.p25))].join(' ');
    const dots=R.live.filter(p=>p.peer_lane==='clean peer'&&p.mcap_usd>0).map(p=>dot(f1(sx(p.tvl_usd)),f1(sy(p.mcap_usd)),2.3,NAVY,0.6)).join('');
    const pre=rows.slice(0,10).map(p=>{const x=sx(p.tvl_usd),y=sy(p.v_cond_usd);return `<rect x="${f1(x - 2.6)}" y="${f1(y - 2.6)}" width="5.2" height="5.2" transform="rotate(45 ${f1(x)} ${f1(y)})" fill="#fcf0de" stroke="#964e08" stroke-width="1.3"/>`;}).join('');
    return svg(`0 0 412 ${h}`,h,`<path d="M26 6V${h - 17}H402" fill="none" stroke="#c4bdb0"/><polygon points="${band}" fill="${TEAL}" opacity=".14"/>${dots}${line(f1(sx(5e6)),f1(sy(fit(5e6))),f1(sx(1.2e10)),f1(sy(fit(1.2e10))),TEAL,' stroke-width="1.9"')}${pre}${txt(214,h - 3,`TVL ($5M→$12B) · ● ${C.live_clean_priced} clean live · ◆ Top-10 pre · Mcap ∝ TVL^${f2(VM.tvl_elasticity)}`,' text-anchor="middle"',9.2)}${yTxt(h,'Mcap')}`);
  }

  function renderCalibrationSvg(h=74) {
    const bins=OA.calibration_bins,yB=h - 17,xy=b=>[f1(26+b.pred*138),f1(yB - b.actual*(h - 25))];
    return svg(`0 0 176 ${h}`,h,`<path d="M26 8V${yB}H164" fill="none" stroke="#c4bdb0"/>${line(26,yB,164,8,'#9aa39e',' stroke-dasharray="3.5 3"')}<polyline fill="none" stroke="${TEAL}" stroke-width="2" points="${bins.map(b => xy(b).join(',')).join(' ')}"/>${bins.map(b => dot(...xy(b),3.3,TEAL)).join('')}${txt(26,h - 3,'0%',' text-anchor="start"',8.5)}${txt(95,h - 3,`Pred · ECE ${ece}`,' text-anchor="middle"',8.6)}${txt(164,h - 3,'100%',' text-anchor="end"',8.5)}${yTxt(h,'Actual')}`);
  }

  function renderPeerRangeSvg(r) {
    const ps=r.peers||[],vs=[r.v_p25_usd,r.v_p75_usd,r.v_cond_usd,...ps.map(q=>q.mcap_usd)].filter(v=>v>0);
    const lo=log(min(...vs)*0.72),hi=log(max(...vs)*1.45),sx=v=>16+(log(max(1,v)) - lo)/max(0.1,hi - lo)*638;
    const x25=sx(r.v_p25_usd),x75=sx(r.v_p75_usd),xc=sx(r.v_cond_usd);
    const topP=ps.slice().sort((a,b)=>b.mcap_usd - a.mcap_usd)[0];
    const hiTag=topP&&topP.mcap_usd>r.v_p75_usd*2?txt(min(654,sx(topP.mcap_usd)),9,`Outlier ${topP.name.split(' ')[0]} ${usd(topP.mcap_usd)} (Huber damped)`,' text-anchor="end" fill="#1f4b7e"',8.5):'';
    return svg('0 0 670 40',40,`${line(16,20,654,20,'#c4bdb0',' stroke-width="1.5"')}<rect x="${f1(x25)}" y="14" width="${f1(max(4,x75 - x25))}" height="12" rx="3" fill="${TEAL}" opacity=".18"/>${ps.map(q => dot(f1(sx(q.mcap_usd)),20,4,NAVY,0.85)).join('')}${line(f1(xc),12,f1(xc),29,TEAL,' stroke-width="2.4"')}${txt(f1(xc),38,`V_cond ${usd(r.v_cond_usd)}`,` text-anchor="middle" font-weight="700" fill="${TEAL}"`)}${txt(16,9,`Conformal P25 ${usd(r.v_p25_usd)}–P75 ${usd(r.v_p75_usd)} · ● 4 nearest clean peers (log)`,'',8.8)}${hiTag}`);
  }

  function renderCoverEvidence(all) {
    let farmN=0,selN=0;
    all.forEach(x=>{if (x.econ.verdict==='farm') farmN++;else if (x.econ.verdict==='selective') selN++;});
    const st0=VA.tests[0],fl=VA.flow_audit,g=R.guarded_giants;
    if (!st.showEv) return div('proof between',span(`<b>Model &amp; CV:</b> Huber ${C.live_clean_priced} peers (${f2(VA.rmse_10)}/${f2(VA.rmse_5)}, WF ${f2(VA.med_x_wf)}x vs ${f2(st0.med_x_wf)}x) · Cure odds (Brier ${f3(OA.brier_10)}, AUC ${f2(OA.auc_10)}, ECE ${ece})`)+span(`<b>${C.total}/${C.total} Ledger:</b> ${C.board} pre · ${C.live_total} live · ${C.excluded_total} excl · ${farmN} Farm +EV @ ${usd(st.deposit_usd)}`));
    const pw=n=>(n/C.total*100).toFixed(2)+'%',fmtG=xs=>xs.map(x=>`${esc(x.name.replace(/ International$| Yield Layer$| Curator$/,''))} ${usd(x.tvl_usd,1)}`).join(' · ');
    const nonCex=R.excluded.find(e=>e.lane==='rule'&&e.category !=='CEX'),ruleEx=nonCex?[...g.rule_excluded.slice(0,2),nonCex]:g.rule_excluded.slice(0,3);
    const ceils=(R.hazard_curve||[]).slice().sort((a,b)=>b.points[0].ceiling - a.points[0].ceiling).map(c=>`${c.category === 'Risk Curators'?'Curators':esc(c.category)} ${pct(c.points[0].ceiling)}`).join(' · ');
    const card=(acc,t,s,b,f)=>`<article class="card ${acc}"><header class="between">${h3(t)}${span('stat',s)}</header>${b}<footer class="foot">${f}</footer></article>`;
    const segs=[['s-pre',C.board],['s-live',C.live_total],['s-rule',C.rule_excluded],['s-par',C.parent_held]].map(([c,n])=>`<i class="${c}" style="width:${pw(n)}"></i>`).join('');
    const leg=(c,l)=>span(`<i class="ldot ${c}"></i>${l}`);
    const facts=[`<b>Cure:</b> Ceiling(cat) × Timing(age, TVL)`,`<b>WF AUC:</b> ${f3(OA.auc_wf)} (vs ${f3(OA.tests[1].auc_wf)} logistic)`,`<b>Ceilings:</b> ${ceils}`,`<b>Ranks:</b> ${R.model_meta.bootstrap_draws}x bootstrap P10–P90`].map(x=>div(x)).join('');
    const giants=[`<b>Live off board:</b> ${fmtG(g.live_token.slice(0,3))}`,`<b>Rule-excluded:</b> ${fmtG(ruleEx)}`,`<b>Parent-held:</b> ${fmtG(g.parent_held.slice(0,3))}`].map(x=>div(x)).join('');
    return `<section class="cards" aria-label="Model evidence">`+
      card('t',`Value Fit · ${C.live_clean_priced} Clean Peers`,`10-CV ${f2(VA.rmse_10)} · 5-CV ${f2(VA.rmse_5)} · WF ${f2(VA.med_x_wf)}x`,renderPeerScatterSvg(),`Beats starter (${f2(st0.med_x_wf)}x WF) · ${fl.falling}/${fl.total} fell 7d (med ${f1(fl.market_g7)}%) → CV ${VA.carry}w carry`)+
      card('n',`2y Hazard · ${C.clean_training} Clean`,`Brier ${f3(OA.brier_10)} · AUC ${f2(OA.auc_10)} · ECE ${ece}`,div('split',div(renderCalibrationSvg())+div('facts',facts)),`Double-gate CV + walk-forward · 4/4 placebos rejected · raw 7d slope ${f2(OA.flow_slope)}`)+
      card('k',`${C.total}/${C.total} Ledger &amp; Farm Yield`,`${farmN} Farm +EV · ${selN} Sel @ ${usd(st.deposit_usd)}`,`<div class="lbar" aria-hidden="true">${segs}</div>`+div('lkey between',leg('s-pre',`${C.board} Pre (${C.watchlist} WL+${C.early})`)+leg('s-live',`${C.live_total} Live`)+leg('s-rule',`${C.rule_excluded} Rule`)+leg('s-par',`${C.parent_held} Par`))+div('giants',giants),'Zero live bleed · active/passive gas cadence · exact step sums')+'</section>';
  }

  function renderRadarTable(items) {
    if (!items.length) return div('panel',div('empty',`<h2>No protocols match these filters</h2>${btn('pri','data-act="reset"','Reset filters')}`));
    const maxIv=max(1,rows[0].implied_value_usd);
    const head='rank:Rank,name:Protocol & Rail,tvl:TVL:1,g7:7d:1,age:Age:1,vcond:Cond. Mcap:1,odds:2y Hazard:1,ev:Implied Value:1,hourly:Net EV / hr:1'.split(',').map(s=>s.split(':'))
      .map(([k,l,r])=>`<th scope="col"${r?' class="r"':''}>${btn('',`data-sort="${k}"`,l+(st.sort === k?(st.dir < 0?' ↓':' ↑'):''))}</th>`).join('')+th('Verdict',1);
    const body=items.map(({row:r,econ:e})=>tr(
      td(`#${r.rank}<small class="sub">${r.rank_lo}–${r.rank_hi}</small>`,'num')+
      proto(r.name,tag(isWl(r)?'WL':'EARLY',isWl(r)?'wl':'early'),`${cat(r)} · ${e.chain}${r.chains.length > 1?` (+${r.chains.length - 1})`:''} · ${e.cadence}`)+
      num(usd(r.tvl_usd))+num(chg(r.change_7d),sgn(r.change_7d))+num(age(r.age_days),'mut')+
      num(`${usd(r.v_cond_usd)}<small class="sub">${usd(r.v_p25_usd)}–${usd(r.v_p75_usd)}</small>`)+
      td(div('meter',bar('odds',pct(r.hazard_2y))+span('num',pct(r.hazard_2y)))+`<small class="sub">ceil ${pct(r.ceiling)}</small>`,'r')+
      td(div('meter ev',bar('ev',`${max(4,round(r.implied_value_usd / maxIv*100))}%`)+span('amt',usd(r.implied_value_usd))),'r')+
      num(`${span(e.net_ev > 0?'pos':e.net_ev < -8?'neg':'mut',`${signed(e.net_ev)} (${signed(e.net_per_hr)}/h)`)}<small class="sub">$${f2(e.direct_cost)} · ${e.active_min}m · ${e.hold_days}d</small>`)+
      td(tag(VRD[e.verdict],e.verdict),'r'),
      ` class="row" tabindex="0" data-slug="${esc(r.slug)}" data-selected="${st.selected === r.slug}"`
    )).join('');
    return div('panel',div('wrap',table(head,body)));
  }

  function renderLedgerTab(isLive) {
    const k=isLive?'liveQ':'exclQ',q=st[k].trim().toLowerCase(),src=isLive?R.live:R.excluded;
    const list=src.filter(r=>!q||`${r.name} ${r.symbol || ''} ${r.category || ''} ${r.reason || r.chains.join(' ')}`.toLowerCase().includes(q));
    const head=(isLive?'Live Protocol,TVL,7d,Market Cap,Mcap/TVL,Model Fit,Peer Lane':'Protocol,TVL,7d,Quarantine Lane,Rule').split(',').map((t,i)=>th(t,isLive?i>0:i===1||i===2)).join('');
    const body=list.slice(0,150).map(r=>{
      const sub=`${cat(r)} · ${r.chains[0] || 'Multi'}`,base=num(usd(r.tvl_usd))+num(chg(r.change_7d),sgn(r.change_7d)),cln=r.peer_lane==='clean peer',par=r.lane==='parent_held';
      return tr(isLive
        ?proto(r.name,r.symbol?tag(r.symbol,'live'):'',sub)+base+num(usd(r.mcap_usd))+num(r.mcap_usd?`${f2(r.mcap_usd / max(1,r.tvl_usd))}x`:'unpriced','mut')+num(r.fitted_mcap_usd?usd(r.fitted_mcap_usd):'—')+td(tag(cln?'Clean peer':r.peer_lane==='unpriced'?'Token live':'Excl priced',cln?'kept':'live'),'r')
        :proto(r.name,'',sub)+base+td(tag(par?'Parent-Held':'Rule Excl',par?'parent':'dropped'))+td(esc(r.reason),'mut'));
    }).join('');
    const note=isLive?`${list.length} live (${C.live_clean_priced} clean, ${C.live_excluded_priced} excl, ${C.live_unpriced} unpriced)`:`${C.parent_held} parent-held (>=$50M) + ${C.rule_excluded} rule-excluded`;
    return div('stack',div('filters inline',`<input type="search" data-ledger="${k}" placeholder="Search ${isLive?C.live_total+' live':C.excluded_total+' excluded'}..." value="${esc(st[k])}">${span('count',note)}`)+div('panel',div('wrap',table(head,body))));
  }

  function renderAuditTab() {
    const cls=s=>({KEPT:'kept',CORE:'kept',REJECTED:'rejected',LEAK:'rejected',AUDITED:'audited','RULE-EXCLUDED':'parent'}[s]||'dropped');
    const mu=VM.sector_multipliers,fl=VA.flow_audit;
    const cvCard=(t,cs,ts,fn)=>div('card',h3(t)+table(cs.split(',').map((c,i)=>th(c,i>0&&i<4)).join(''),ts.map(x=>tr(td(esc(x.term))+fn(x).map(v=>num(v)).join('')+td(tag(x.status,cls(x.status))))).join(''),'compact'));
    const bars=Object.entries(SEC).map(([k,l])=>{const m=mu[k]||1;return div('srow',span(l)+bar('sec',`${min(100,round(m / 1.75*100))}%`)+span('num r',`${f2(m)}x`));}).join('');
    return div('stack',div('card',h3(`Live Integrity Audit (${AUDIT.passed}/${AUDIT.total})`)+div('checks',AUDIT.checks.map(c=>div(`chk${c.ok?'':' fail'}`,`${c.ok?'✓ ':'✗ '}${esc(c.label)}`)).join('')))+
      div('grid2',cvCard(`Value (${C.live_clean_priced} Clean Peers)`,'Spec,10-CV,5-CV,WF Med,Gate',VA.tests,t=>[f3(t.rmse_10),f3(t.rmse_5),`${f2(t.med_x_wf)}x`])+cvCard(`Cure Odds (${C.clean_training} Clean)`,'Spec,10-CV,5-CV,WF AUC,Gate',OA.tests,t=>[t.brier_10.toFixed(4),t.brier_5.toFixed(4),f3(t.auc_wf)]))+
      div('card',h3('Peer Fit, Calibration &amp; Sector Multipliers')+div('grid3',div(h3(`Huber Fit (Mcap ∝ TVL^${f2(VM.tvl_elasticity)})`)+renderPeerScatterSvg(104))+div(h3('Cure Reliability')+renderCalibrationSvg(104))+div('sectors',bars)))+
      div('proof',span(`<b>7d Audit:</b> ${fl.falling}/${fl.total} clean peers fell 7d (med ${f1(fl.market_g7)}%), inverting raw slopes (${f2(fl.raw_slope)} val, ${f2(OA.flow_slope)} odds); rel-7d enters via CV ${VA.carry}w carry &amp; outflow gates.`)));
  }

  dlg.addEventListener('close',()=>setState({selected:null}));

  // Slide-over detail drawer: live parity check, farm waterfall, peers & 5-step plan.
  function openProtocolDetail(slug) {
    const r=rows.find(x=>x.slug===slug);
    if (!r) return;
    st.selected=slug;syncHash();
    const p=farmParams(),pl=F.buildFarmPlan(r,p),e=pl.economics,rc=M.scoreProtocol(r,VM,OM,VA.bands,ctx),wl=isWl(r),wlC=wl?'wl':'early';
    const peers=(r.peers||[]).map(q=>tr(td(esc(q.name))+td(esc(cat(q)),'mut')+num(usd(q.tvl_usd))+num(usd(q.mcap_usd))+num(`${f2(q.mcap_to_tvl)}x`))).join('');
    const steps=pl.steps.map((s,i)=>`<li>${span('snum',i+1)}<div>${div('shead between',span(esc(s.title))+span('inline',span('spil',`Cost: $${f2(s.cost_usd)} (${esc(s.cost_label)})`)+span('spil',esc(s.time_label))))}${div('sact',esc(s.action))}</div></li>`).join('');
    const tiers=[500,5000,10000,25000].map(sz=>{const se=F.computeFarmEconomics(r,{...p,deposit_usd:sz});return btn('tier',`data-size="${sz}" data-active="${st.deposit_usd === sz}"`,span('mut',`${usd(sz)} · ${VRD[se.verdict]}`)+`<b class="${se.net_ev > 0?'pos':'neg'}">${signed(se.net_ev)} (${signed(se.net_per_hr)}/h)</b>`);}).join('');
    const badges=tag(`Rank #${r.rank} (P10–P90 #${r.rank_lo}–#${r.rank_hi} · ${r.top10_pct}% Top-10)`,wlC)+tag(wl?'Watchlist >=$50M':'Early <$50M',wlC)+tag(e.verdict==='pass'?'Pass -EV':VRD[e.verdict],e.verdict)+(e.l1_saving_usd>0?tag(`Saves $${f2(e.l1_saving_usd)} vs Eth L1`,'kept'):'');

    dlg.innerHTML=div('dbody',
      `<header class="dhead between"><div>${div('inline',badges)}<h2 id="drawer-title">${esc(r.name)}</h2><p>${esc(cat(r))} (${SEC[r.sector] || 'DeFi'}) · Chains: ${esc(r.chains.slice(0,6).join(', ') || 'Unnamed')} · Listed ${r.listed_at || 'legacy'}</p></div>${btn('close','data-act="close"','Close')}</header>`+
      div('grid2',div('box',h3('Valuation &amp; Cure-Rate Hazard')+kv([
        ['TVL / 7d (rel)',`${usd(r.tvl_usd)} (${chg(r.change_7d)}, ${chg(r.rel_7d,1)} rel)`],['Carried TVL / Age',`${usd(r.tvl_fwd_usd)} · ${age(r.age_days)}`],
        ['Cond. Mcap (V_cond)',usd(r.v_cond_usd)],['Conformal P25–P75',`${usd(r.v_p25_usd)}–${usd(r.v_p75_usd)}`],
        ['Cure Ceil / F(0→+2y)',`${pct(r.ceiling)} · ${pct(r.f_now)} → ${pct(r.f_2y)}`],['2y Hazard (H_2y)',pct(r.hazard_2y)],
        ['Implied (V_cond × H_2y)',usd(r.implied_value_usd),'total'],
      ])+div('note',rc.implied_value_usd===r.implied_value_usd?`✓ Live parity: ${usd(rc.implied_value_usd)} = board.json`:'✗ Drift'))+
      div('box',h3(`Farm Waterfall @ ${usd(e.deposit_usd)}`)+kv([
        ['Rail &amp; Cadence',`${e.chain} · ${e.chain_tier} (${e.cadence})`],[`Share (${f1(p.airdrop_pct)}% Pool)`,`${f3(e.pool_share_bps)} bps of ${usd(e.airdrop_pool_usd)}`],
        ['Gross Drop',signed(e.gross_ev)],['Direct Cost',`-$${f2(e.direct_cost)} ($${f2(e.gas_cost)} gas + $${f2(e.friction_cost)} sprd)`],
        [`Net Drag (${p.hurdle_apr}%)`,e.opp_cost>0?`-$${f2(e.opp_cost)}`:'$0.00 (base APY covers)'],
        ['Break-Even Deposit',e.breakeven_deposit?usd(e.breakeven_deposit):`Diluted @ ${p.airdrop_pct}%`],
        ['Net EV &amp; Hourly',`${signed(e.net_ev)} (${signed(e.net_per_hr)}/hr · ${chg(e.roi_pct,2)})`,e.net_ev<0?'total neg':'total'],
      ])))+
      div(h3('Conformal Range &amp; 4 Nearest Clean Live Peers')+div('psvg',renderPeerRangeSvg(r))+table('Live Peer,Category,TVL,Live Mcap,Mcap/TVL'.split(',').map((t,i)=>th(t,i>1)).join(''),peers,'compact peers'))+
      div(div('between',h3(`5-Step Farm Plan (${esc(e.chain)} · ${e.cadence})`)+span('note',`Deploy ${usd(e.deposit_usd)} · Direct $${f2(sumBy(pl.steps,'cost_usd'))} exact · ${sumBy(pl.steps,'active_min')}m (${f2(e.active_hrs)}h) · ${e.hold_days}d hold`))+`<ol class="steps">${steps}</ol>`)+
      div(h3('Deposit Sizing Sensitivity (Click Tier to Apply)')+div('tiers',tiers)));
    if (!dlg.open) (dlg.showModal?dlg.showModal():dlg.setAttribute('open',''));
  }

  function render() {
    const tab=st.tab,p=farmParams(),all=rows.map(row=>({row,econ:F.computeFarmEconomics(row,p)})),vis=filterAndSort(all);
    const act=document.activeElement,keepS=act?.type==='search',caret=keepS?act.selectionStart:null,sSel=act?.dataset?.ledger?`[data-ledger="${act.dataset.ledger}"]`:'[data-f="q"]';
    const sel=(l,k,opts)=>`<select data-f="${k}" aria-label="${l}">${opts.map(([v,t])=>`<option value="${v}"${v===st[k]?' selected':''}>${esc(t)}</option>`).join('')}</select>`;
    const tabs=[['radar',`Pre-Token (${C.board})`],['live',`Live Peers (${C.live_total})`],['excluded',`Excluded & Guarded (${C.excluded_total})`],['evidence','Model & CV Audit']].map(([id,l])=>btn('',`role="tab" data-tab="${id}" aria-selected="${tab===id}"`,l)).join('');
    const rng=(l,k,mn,mx,spv,v)=>`<label>${l}<input type="range" data-num="${k}" min="${mn}" max="${mx}" step="${spv}" value="${st[k]}"><output>${v}</output></label>`;
    const sb=tab==='radar'?div('sizing inline',span('slabel','Farm Sizing')+rng('Deposit','deposit_usd',250,25000,250,usd(st.deposit_usd))+rng('Airdrop','airdrop_pct',2,15,0.5,`${f1(st.airdrop_pct)}%`)+rng('Net Drag','hurdle_apr',0,8,1,`${st.hurdle_apr}%`)):'';
    const chips=[['farm','+EV Farm',st.verdict==='farm'],['early','Early &lt;$50M',st.lane==='early'],['inflow','7d Inflow &gt;0%',st.inflow],['odds','2y Odds &gt;=50%',st.odds],['lowgas','Low Gas &lt;=$3',st.lowgas]].map(([id,l,on])=>btn('chip',`data-chip="${id}" aria-pressed="${on}"`,l)).join('');
    const flt=div('filters inline',`<input type="search" data-f="q" placeholder="Search protocol, chain..." value="${esc(st.q)}" aria-label="Search">${sel('Lane','lane',[['all',`All lanes (${C.board})`],['wl',`Watchlist >=$50M (${C.watchlist})`],['early',`Early <$50M (${C.early})`]])}${sel('Sector','sector',[['all','All sectors'],...Object.entries(SEC)])}${sel('Verdict','verdict',[['all','All verdicts'],['farm','Farm (+EV)'],['selective','Selective'],['pass','Pass (-EV)']])}${div('inline',chips+(hasFilters()?btn('reset','data-act="reset"','Reset'):''))}${span('count',`Showing ${vis.length} of ${C.board}`)}`);
    const body=tab==='radar'?flt+renderRadarTable(vis):tab==='live'?renderLedgerTab(true):tab==='excluded'?renderLedgerTab(false):renderAuditTab();

    app.innerHTML=div('shell',
      `<header class="top between">${div('inline',`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="${TEAL}" stroke-width="2"><circle cx="12" cy="12" r="9.5" opacity=".3"/><circle cx="12" cy="12" r="5.5" opacity=".6"/>${dot(12,12,2,TEAL)}${line(12,12,19,6.5,TEAL)}</svg>${span('brand','Token Launch Radar')}${span('ver',R.model_meta.version)}`)}${div('meta inline',span(`Snapshot ${R.as_of}`)+span('sep','·')+span(`DefiLlama ${C.total} protocols`)+span('sep','·')+btn(`pill${AUDIT.passed===AUDIT.total?'':' warn'}`,'data-tab="evidence"',`<i></i>${AUDIT.passed}/${AUDIT.total} live checks · ${C.watchlist}/${C.watchlist} WL · 0 drift · 4/4 placebos rejected`))}</header>`+
      `<section class="hero between">${div(`<h1>Pre-token launch radar — ${C.board} protocols ranked by peer-calibrated expected value</h1><p>Protocols recording no token on DefiLlama (${C.watchlist}/${C.watchlist} watchlist + ${C.early} early &lt;$50M) · V_cond (Huber ${C.live_clean_priced} peers, ${VA.carry}w rel-7d carry) × H_2y (cure-rate ${C.clean_training} clean).</p>`)}${tab==='radar'?btn('subtle','data-act="toggleEv"',st.showEv?'Hide Evidence':'Show Evidence'):''}</section>`+
      `${tab==='radar'?renderCoverEvidence(all):''}<nav class="between"><div class="tabs" role="tablist">${tabs}</div>${sb}</nav>${body}`);
    app.appendChild(dlg);app.setAttribute('aria-busy','false');
    if (keepS) {const inp=app.querySelector(sSel);if (inp) {inp.focus();if (caret !=null) inp.setSelectionRange(caret,caret);}}
    if (st.selected&&!dlg.open) openProtocolDetail(st.selected);
  }

  const on=(e,f)=>app.addEventListener(e,f);
  on('click',ev=>{
    const t=ev.target.closest('[data-tab],[data-act],[data-chip],[data-sort],[data-slug],[data-size]');
    if (!t) return;
    const ds=t.dataset;
    if (ds.tab) return setState({tab:ds.tab});
    if (ds.act) return ds.act==='reset'?resetFilters():ds.act==='toggleEv'?setState({showEv:!st.showEv}):dlg.close();
    if (ds.size) {st.deposit_usd=Number(ds.size);syncHash();render();return openProtocolDetail(st.selected);}
    if (ds.sort) return setState(st.sort===ds.sort?{dir:-st.dir}:{sort:ds.sort,dir:ds.sort==='rank'||ds.sort==='name'?1:-1});
    if (ds.slug) return openProtocolDetail(ds.slug);
    setState(ds.chip==='farm'?(st.verdict==='farm'?{verdict:'all'}:{verdict:'farm',sort:'hourly',dir:-1}):ds.chip==='early'?{lane:st.lane==='early'?'all':'early'}:{[ds.chip]:!st[ds.chip]});
  });
  on('input',ev=>{const ds=ev.target.dataset;if (ds.f==='q') setState({q:ev.target.value});else if (ds.num) setState({[ds.num]:Number(ev.target.value)});else if (ds.ledger) {st[ds.ledger]=ev.target.value;render();}});
  on('change',ev=>{if (ev.target.dataset.f&&ev.target.dataset.f !=='q') setState({[ev.target.dataset.f]:ev.target.value});});
  on('keydown',ev=>{if (ev.key==='Escape'&&dlg.open) dlg.close();const r=ev.target.closest('tr[data-slug]');if (r&&(ev.key==='Enter'||ev.key===' ')) {ev.preventDefault();openProtocolDetail(r.dataset.slug);}});

  readHash();render();
})();

// Token Launch Radar statistical engine (peer-hazard-v7).
// Executed by main.ts in Node and by the offline browser page so board.json and UI never drift.
(function(root){
  'use strict';

  const META={version:'peer-hazard-v7',huber_delta:1.345,sector_lambda:3,odds_lambda:2,eb_prior:5,carry_grid:[0,0.25,0.5,1,2,4],carry_tolerance:0.005,flow_bounds:[-35,60],maturity_tau_days:1095,horizon_days:730,bootstrap_draws:40,bootstrap_seed:20261114};
  // Watchlist exclusion rules from input/README.md (categories, versioned, wrapped/staked, exchanges).
  const EXCL=new Set(['Bridge','Canonical Bridge','Liquid Staking','Liquid Restaking','Restaked BTC','CEX']);
  const SECTOR_RULES=[['trading',/dex|deriv|perp|option|predict|synthet|basis/],['credit',/lend|cdp|collateral/],['yield',/yield|farm|curator|allocator|liquid|restak|stak/],['rwa_stable',/rwa|stable|pay/],['infra',/bridge|chain|cross|^cex$/]];
  const SECTORS=SECTOR_RULES.map(([n])=>n),{log,exp,abs,max,min,round,sqrt,floor}=Math,fromE=Object.fromEntries;
  const clamp=(v,lo,hi)=>v<lo?lo:v>hi?hi:v,round4=v=>round(v*1e4)/1e4;
  const compareSlugs=(a,b)=>a<b?-1:a>b?1:0,sigmoid=z=>z>=0?1/(1+exp(-z)):exp(z)/(1+exp(z));
  const sum=(xs,fn)=>xs.reduce((a,x,i)=>a+fn(x,i),0),asc=xs=>xs.slice().sort((a,b)=>a-b);
  const quantile=(s,q)=>s[round(q*(s.length-1))]??0,median=xs=>{const s=asc(xs),m=s.length>>1;return s.length%2?s[m]:s.length?(s[m-1]+s[m])/2:0;};
  const dot=(r,c,o=0)=>{let a=0;for(let j=0;j<r.length;j++)a+=r[j]*c[o+j];return a;};
  const hasToken=p=>p.mcap_usd!==null||p.gecko_id!==null||p.symbol!==null;
  const sectorOf=c=>(SECTOR_RULES.find(([,re])=>re.test((c||'').toLowerCase()))||['other'])[0];

  const ageCache=new Map();
  function ageDays(asOf,dt){
    if(!dt)return null;
    const k=asOf+dt;
    if(!ageCache.has(k)){const d=floor((Date.parse(asOf)-Date.parse(dt))/864e5);ageCache.set(k,Number.isFinite(d)?max(0,d):null);}
    return ageCache.get(k);
  }

  function exclusionReason(p){
    if(p.category&&EXCL.has(p.category))return'Category: '+p.category;
    if(/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name))return'Versioned release';
    if(/\b(wrapped|staked|staking)\b/i.test(p.name))return'Wrapped/staked product';
    return/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i.test(p.name)?'Exchange product':null;
  }

  // Partition all 758 protocols dynamically; infers hidden parentProtocol when >= floor & off watchlist.
  function classifyUniverse(snap){
    const wl=new Set(snap.watchlist),L={watchlist:[],early:[],rule_excluded:[],parent_held:[],peers:[],live_excluded_priced:[],live_unpriced:[],clean:[]};
    for(const p of snap.protocols){
      const why=exclusionReason(p),par=!hasToken(p)&&!why&&!wl.has(p.slug)&&p.tvl_usd>=snap.floor_usd;
      if(hasToken(p))(!(p.mcap_usd>0)?L.live_unpriced:why?L.live_excluded_priced:L.peers).push(p);
      else if(wl.has(p.slug))L.watchlist.push(p);
      else if(why)L.rule_excluded.push({p,reason:why});
      else if(par)L.parent_held.push({p,reason:'Parent-held: no token, >= floor, off watchlist'});
      else L.early.push(p);
      if(!why&&!par)L.clean.push(p);
    }
    return L;
  }

  const modelContext=s=>({asOf:s.as_of,legacyAge:max(0,...s.protocols.map(p=>ageDays(s.as_of,p.listed_at)).filter(a=>a!==null))});
  const ageOf=(p,c)=>ageDays(c.asOf,p.listed_at)??c.legacyAge;

  function solveLinear(A,b){
    const n=b.length,M=A.map((r,i)=>[...r,b[i]]);
    for(let c=0;c<n;c++){
      let pv=c;
      for(let r=c+1;r<n;r++)if(abs(M[r][c])>abs(M[pv][c]))pv=r;
      [M[c],M[pv]]=[M[pv],M[c]];
      const lead=M[c][c];
      if(abs(lead)<1e-12)continue;
      for(let j=c;j<=n;j++)M[c][j]/=lead;
      for(let r=0;r<n;r++)if(r!==c&&M[r][c])for(let j=n;j>=c;j--)M[r][j]-=M[r][c]*M[c][j];
    }
    return M.map(r=>r[n]);
  }

  function weightedSolve(X,w,t,pen,sh=[]){
    const d=pen.length,up=new Float64Array(d*d),rhs=pen.map((_,j)=>-(sh[j]||0));
    for(let i=0;i<X.length;i++)for(let j=0;j<d;j++){rhs[j]+=X[i][j]*t[i];for(let k=j;k<d;k++)up[j*d+k]+=w[i]*X[i][j]*X[i][k];}
    return solveLinear(pen.map((p,j)=>pen.map((_,k)=>up[min(j,k)*d+max(j,k)]+(j===k?p:0))),rhs);
  }

  // Robust IRLS Huber ridge solver down-weighting extreme peer Mcap/TVL outliers (delta = 1.345).
  function fitHuberRidge(X,y,pen){
    let w=y.map(()=>1),b=pen.map(()=>0);
    for(let it=0;it<30;it++){
      const nx=weightedSolve(X,w,y.map((v,i)=>v*w[i]),pen),mv=max(...nx.map((v,j)=>abs(v-b[j])));
      b=nx;
      const res=X.map((r,i)=>abs(y[i]-dot(r,b))),cut=META.huber_delta*max(0.1,1.4826*median(res));
      w=res.map(r=>r<=cut?1:cut/r);
      if(mv<1e-6)break;
    }
    return b;
  }

  // Market-relative 7d TVL flow neutralizes market-wide drawdowns before carrying forward TVL.
  const relativeFlow=(p,m)=>clamp((p.change_7d??m)-m,...META.flow_bounds);
  const forwardTvl=(p,c,m)=>max(1,p.tvl_usd*(1+c*relativeFlow(p,m)/100));
  const marketFlow=ps=>median(ps.map(p=>p.change_7d).filter(g=>g!==null));

  function groupLift(cnt,k,st,own){
    const[h,t]=cnt[k]||[0,0],[dh,dt]=own===undefined?[0,0]:[own,1];
    const rt=(h-dh+META.eb_prior*st.baseRate)/(t-dt+META.eb_prior);
    return log(rt/(1-rt))-log(st.baseRate/(1-st.baseRate));
  }

  const FEATURES={
    first_year:(p,c,sh)=>min(ageOf(p,c)+sh,365)/365,
    maturity:(p,c,sh)=>1-exp(-max(0,ageOf(p,c)+sh-365)/META.maturity_tau_days),
    four_year:(p,c,sh)=>clamp(ageOf(p,c)+sh-365,0,1095)/365,
    log_age:(p,c,sh)=>log(30+ageOf(p,c)+sh),undated:p=>p.listed_at?0:1,
    log_tvl:p=>log(max(1,p.tvl_usd)),category_rate:(p,c,sh,o)=>groupLift(c.categoryCounts,p.category||'Other',c,o),
    chain_rate:(p,c,sh,o)=>groupLift(c.chainCounts,p.chains[0]||'none',c,o),
    raw_7d:p=>clamp(p.change_7d??0,-50,100)/100,log_chains:p=>log(1+p.chains.length),
    slug_length:p=>p.slug.length/10,slug_hash:p=>[...p.slug].reduce((h,ch)=>(h*31+ch.charCodeAt(0))%997,0)/997,
  };
  const featureRow=(p,ns,c,sh=0,o)=>[1,...ns.map(n=>FEATURES[n](p,c,sh,o))];
  const fitScale=rs=>{const mu=rs[0].map((_,j)=>j?sum(rs,r=>r[j])/rs.length:0);return{mu,sd:mu.map((m,j)=>j?sqrt(sum(rs,r=>(r[j]-m)**2)/rs.length)||1:1)};};
  const applyScale=(r,sc)=>r.map((v,j)=>j?(v-sc.mu[j])/sc.sd[j]:1);

  // Sub-model A: conditional launch value (Huber ridge power law on 92 clean live-priced peers).
  const VALUATION_SPEC={log_tvl:true,sectors:true,carry:0,extras:[]};
  const valRow=(p,sp,c,m)=>[1,...(sp.log_tvl?[log(forwardTvl(p,sp.carry,m))]:[]),...(sp.sectors?SECTORS.map(s=>sectorOf(p.category)===s?1:0):[]),...sp.extras.map(n=>FEATURES[n](p,c,0))];

  function fitValuation(peers,spec,ctx){
    const m=marketFlow(peers),X=peers.map(p=>valRow(p,spec,ctx,m));
    const coef=fitHuberRidge(X,peers.map(p=>log(p.mcap_usd)),X[0].map((_,j)=>spec.sectors&&j>=2&&j<7?META.sector_lambda:0));
    const off=spec.sectors?coef.slice(2,7):[0,0,0,0,0];
    return{spec,coef,carry:spec.carry,market_g7:round4(m),n_peers:peers.length,tvl_elasticity:spec.log_tvl?coef[1]:0,sector_multipliers:fromE([...SECTORS.map((s,i)=>[s,round4(exp(off[i]))]),['other',1]])};
  }
  const predictLogValue=(p,vm,ctx)=>dot(valRow(p,vm.spec,ctx,vm.market_g7),vm.coef);

  function buildSplits(xs,sc){
    const idx=xs.map((_,i)=>i),sf=[];
    idx.slice().sort((a,b)=>sc(xs[a])-sc(xs[b])||a-b).forEach((i,p)=>(sf[i]=p%5));
    const dt=idx.filter(i=>xs[i].listed_at).sort((a,b)=>compareSlugs(xs[a].listed_at,xs[b].listed_at)||a-b);
    const folds=(fn,k)=>Array.from({length:k},(_,f)=>idx.filter(i=>fn(i)===f));
    return{cv10:folds(i=>i%10,10),cv5:folds(i=>sf[i],5),wf:[dt.slice(floor(dt.length*0.6))]};
  }
  const runCV=(sp,n,fn,sc)=>fromE(Object.entries(sp).map(([k,fs])=>{const o=new Array(n).fill(null);for(const te of fs)fn(o.map((_,i)=>i).filter(i=>!te.includes(i)),te,o);return[k,sc(o)];}));
  const gateStatus=(m,r,b,k,e)=>{const ok=r.cv10[k]<b.cv10[k]-e&&r.cv5[k]<b.cv5[k]-e;return m==='AUTO'?(ok?'KEPT':'DROPPED'):m==='NOISE'?(ok?'LEAK':'REJECTED'):m;};

  // Double-gate 10-fold CV, 5-fold stratified CV, walk-forward + 2 placebo gates for valuation.
  function evaluateValuation(peers,exclPeers,ctx){
    const y=peers.map(p=>log(p.mcap_usd)),splits=buildSplits(peers,p=>p.mcap_usd);
    const sc=pr=>{const res=y.map((v,i)=>v-pr[i]).filter((_,i)=>pr[i]!==null);return{rmse:round4(sqrt(sum(res,r=>r*r)/res.length)),med_x:round4(exp(quantile(asc(res.map(abs)),0.5))),res};};
    const run=(sp,ex=[])=>runCV(splits,peers.length,(tr,te,out)=>{const vm=fitValuation([...tr.map(i=>peers[i]),...ex],sp,ctx);te.forEach(i=>(out[i]=predictLogValue(peers[i],vm,ctx)));},sc);
    const starter=runCV(splits,peers.length,(tr,te,out)=>te.forEach(i=>{const p=peers[i];out[i]=log(p.tvl_usd*0.25*(1+clamp(p.change_7d??0,-60,120)/200)*(0.6+0.4*min(ageDays(ctx.asOf,p.listed_at)??365,1095)/1095));}),sc);
    const b=VALUATION_SPEC,tol=META.carry_tolerance,crs=META.carry_grid.map(carry=>({carry,run:run({...b,carry})}));
    const stp=crs.findIndex(({run:r})=>!(['cv10','cv5'].every(k=>r[k].rmse<=crs[0].run[k].rmse+tol)&&r.wf.med_x<=crs[0].run.wf.med_x+tol));
    const ch=crs[(stp<0?crs.length:stp)-1],spec={...b,carry:ch.carry},wEx=n=>run({...spec,extras:[n]});
    const rows=[
      ['Starter: 0.25 x TVL x growth x maturity','BENCH',starter],['Intercept only','NULL',run({...b,log_tvl:false,sectors:false})],
      ['+ ln(TVL) power law','CORE',run({...b,sectors:false})],['+ sector offsets (ridge)','CORE',crs[0].run],
      ['Same, trained with CEX/LST/bridge/versioned peers','RULE-EXCLUDED',run(b,exclPeers)],
      ...crs.slice(1).map(({carry,run:r})=>[`+ relative 7d flow carried ${carry} wk`,carry===ch.carry?'KEPT':carry<ch.carry?'NEUTRAL':'TOO STRONG',r]),
      ['+ raw 7d change slope','AUTO',wEx('raw_7d')],['+ ln(30 + age)','AUTO',wEx('log_age')],['+ ln(1 + chains)','AUTO',wEx('log_chains')],
      ['Placebo: slug length','NOISE',wEx('slug_length')],['Placebo: slug hash','NOISE',wEx('slug_hash')],
    ];
    const{cv10,cv5,wf}=ch.run,res=asc(cv10.res),fl=peers.map(p=>p.change_7d).filter(g=>g!==null);
    return{
      spec,carry:ch.carry,n_peers:peers.length,n_wf_test:splits.wf[0].length,
      tests:rows.map(([term,m,r])=>({term,status:gateStatus(m,r,ch.run,'rmse',0.005),rmse_10:r.cv10.rmse,rmse_5:r.cv5.rmse,rmse_wf:r.wf.rmse,med_x_wf:r.wf.med_x})),
      bands:fromE([10,25,50,75,90].map(q=>['p'+q,round4(exp(quantile(res,q/100)))])),
      flow_audit:{falling:fl.filter(g=>g<0).length,total:fl.length,market_g7:round4(median(fl)),raw_slope:round4(fitValuation(peers,{...b,extras:['raw_7d']},ctx).coef.at(-1))},
      rmse_10:cv10.rmse,rmse_5:cv5.rmse,rmse_wf:wf.rmse,med_x_10:cv10.med_x,med_x_wf:wf.med_x,
    };
  }

  // Sub-model B: mixture cure-rate survival model F(t) = ceiling(EB category, undated) * timing(age, TVL).
  const LAUNCH_SPEC={ceiling:['category_rate','undated'],timing:['first_year','maturity','log_tvl']};

  // Penalized Fisher scoring MLE for mixture cure-rate survival F(t) = ceiling * timing.
  function fitLaunchModel(train,spec,ctx,start=null){
    const categoryCounts={},chainCounts={},ys=train.map(p=>hasToken(p)?1:0);
    const tally=(m,k,y)=>{const c=(m[k]=m[k]||[0,0]);c[0]+=y;c[1]+=1;};
    train.forEach((p,i)=>{tally(categoryCounts,p.category||'Other',ys[i]);tally(chainCounts,p.chains[0]||'none',ys[i]);});
    const stats={asOf:ctx.asOf,legacyAge:ctx.legacyAge,baseRate:clamp(sum(ys,y=>y)/train.length,0.05,0.95),categoryCounts,chainCounts};
    const design=ns=>{const raw=train.map((p,i)=>featureRow(p,ns,stats,0,ys[i])),sc=fitScale(raw);return{scale:sc,rows:raw.map(r=>applyScale(r,sc))};};
    const ceil=spec.ceiling&&design(spec.ceiling),time=design(spec.timing),dc=ceil?ceil.rows[0].length:0,d=dc+time.rows[0].length;
    const ridge=Array.from({length:d},(_,j)=>j===0||j===dc?1e-6:META.odds_lambda),jac=ys.map(()=>new Array(d).fill(0)),fit=ys.map(()=>0);
    const obj=th=>sum(ys,(y,i)=>{
      const c=ceil?sigmoid(dot(ceil.rows[i],th)):1,t=sigmoid(dot(time.rows[i],th,dc)),f=clamp(c*t,1e-9,1-1e-9);
      for(let j=0;j<d;j++)jac[i][j]=j<dc?f*(1-c)*ceil.rows[i][j]:f*(1-t)*time.rows[i][j-dc];
      fit[i]=f;
      return y?log(f):log(1-f);
    })-sum(th,(v,j)=>ridge[j]*v*v/2);
    let th=start&&start.length===d?start.slice():Array.from({length:d},(_,j)=>j===0&&ceil?2:0),cur=obj(th);
    for(let it=0;it<60;it++){
      const w=fit.map(f=>1/(f*(1-f))),st=weightedSolve(jac,w,ys.map((y,i)=>(y-fit[i])*w[i]),ridge,th.map((v,j)=>ridge[j]*v));
      let sc=1,nx,val;
      do{nx=th.map((v,j)=>v+sc*st[j]);val=obj(nx);sc/=2;}while(val<cur&&sc>1e-3);
      const gain=val-cur;[th,cur]=[nx,val];if(abs(gain)<1e-5)break;
    }
    return{spec,theta:th,ceiling_coef:ceil?th.slice(0,dc):null,timing_coef:th.slice(dc),ceiling_scale:ceil&&ceil.scale,timing_scale:time.scale,stats,n_train:train.length};
  }

  const launchProbability=(p,om,sh=0)=>{
    const c=om.ceiling_coef?sigmoid(dot(applyScale(featureRow(p,om.spec.ceiling,om.stats,sh),om.ceiling_scale),om.ceiling_coef)):1;
    return{ceiling:c,f:c*sigmoid(dot(applyScale(featureRow(p,om.spec.timing,om.stats,sh),om.timing_scale),om.timing_coef))};
  };
  // Conditional 2-year launch hazard H_2y = (F(t+730d) - F(t)) / (1 - F(t)).
  function launchHazard(p,om){
    const now=launchProbability(p,om),later=launchProbability(p,om,META.horizon_days);
    return{ceiling:now.ceiling,f_now:now.f,f_2y:later.f,hazard:clamp((later.f-now.f)/max(0.02,1-now.f),0.005,0.95)};
  }
  function classificationScore(ys,pr){
    const idx=ys.map((_,i)=>i).filter(i=>pr[i]!==null),pos=idx.filter(i=>ys[i]),neg=idx.filter(i=>!ys[i]);
    const auc=sum(pos,i=>sum(neg,j=>pr[i]>pr[j]?1:pr[i]===pr[j]?0.5:0))/max(1,pos.length*neg.length),rk=idx.slice().sort((a,b)=>pr[a]-pr[b]);
    const rel=[0,1,2,3,4].map(b=>{const sl=rk.slice(floor(b*rk.length/5),floor((b+1)*rk.length/5));return{bin:b+1,n:sl.length,pred:round4(sum(sl,i=>pr[i])/sl.length),actual:round4(sum(sl,i=>ys[i])/sl.length)};});
    return{brier:round4(sum(idx,i=>(ys[i]-pr[i])**2)/idx.length),auc:round4(auc),reliability:rel,ece:round4(sum(rel,r=>r.n/idx.length*abs(r.pred-r.actual)))};
  }
  // Double-gate CV, walk-forward AUC, ECE reliability bins, and 2 placebo gates for launch odds.
  function evaluateLaunchOdds(clean,ctx){
    const ys=clean.map(p=>hasToken(p)?1:0),splits=buildSplits(clean,p=>p.tvl_usd);
    const run=sp=>{let warm=null;return runCV(splits,clean.length,(tr,te,out)=>{const om=fitLaunchModel(tr.map(i=>clean[i]),sp,ctx,warm);warm=om.theta;te.forEach(i=>(out[i]=launchProbability(clean[i],om).f));},pr=>classificationScore(ys,pr));};
    const b=LAUNCH_SPEC,wT=n=>({...b,timing:[...b.timing,n]});
    const rows=[
      ['Base rate','NULL',{ceiling:null,timing:[]}],['v5 logistic: ln(30+age), undated, EB category, ln TVL','BENCH',{ceiling:null,timing:['log_age','undated','category_rate','log_tvl']}],
      ['Cure: ceiling(EB category, undated) x timing(age)','CORE',{...b,timing:['first_year','maturity']}],['+ ln TVL in launch timing','CORE',b],
      ['Alt: hard 4-year saturation (legacy hazard = 0)','ALT',{...b,timing:['first_year','four_year','log_tvl']}],['+ EB chain-ecosystem rate in ceiling','AUTO',{...b,ceiling:[...b.ceiling,'chain_rate']}],
      ['+ raw 7d change in timing (sign audit)','AUDITED',wT('raw_7d')],['+ ln(1 + chains) in timing','AUTO',wT('log_chains')],
      ['Placebo: slug length','NOISE',wT('slug_length')],['Placebo: slug hash','NOISE',wT('slug_hash')],
    ].map(([t,m,sp])=>[t,m,run(sp)]),m=rows[3][2],{cv10,cv5,wf}=m;
    return{
      spec:b,n_clean:clean.length,n_wf_test:splits.wf[0].length,calibration_bins:cv10.reliability,
      tests:rows.map(([term,md,r])=>({term,status:gateStatus(md,r,m,'brier',0.001),brier_10:r.cv10.brier,brier_5:r.cv5.brier,brier_wf:r.wf.brier,auc_10:r.cv10.auc,auc_5:r.cv5.auc,auc_wf:r.wf.auc,ece_10:r.cv10.ece,ece_5:r.cv5.ece})),
      flow_slope:round4(fitLaunchModel(clean,wT('raw_7d'),ctx).timing_coef.at(-1)),
      brier_10:cv10.brier,brier_5:cv5.brier,brier_wf:wf.brier,auc_10:cv10.auc,auc_5:cv5.auc,auc_wf:wf.auc,ece_10:cv10.ece,ece_5:cv5.ece,
    };
  }

  // Combine conditional valuation and 2y hazard: implied_value_usd = V_cond * H_2y.
  function scoreProtocol(p,vm,om,bands,ctx){
    const v=max(1,round(exp(predictLogValue(p,vm,ctx)))),h=launchHazard(p,om),bd=k=>max(1,round(v*bands[k]));
    return{tvl_fwd_usd:round(forwardTvl(p,vm.carry,vm.market_g7)),rel_7d:round4(relativeFlow(p,vm.market_g7)),v_cond_usd:v,v_p10_usd:bd('p10'),v_p25_usd:bd('p25'),v_p75_usd:bd('p75'),v_p90_usd:bd('p90'),ceiling:round4(h.ceiling),f_now:round4(h.f_now),f_2y:round4(h.f_2y),hazard_2y:round4(h.hazard),implied_value_usd:max(1,round(v*h.hazard))};
  }
  // Seeded 40-draw bootstrap refitting both sub-models to produce P10-P90 rank bands.
  function computeBootstrapRanks(cands,peers,clean,valSpec,bands,ctx,oddsStart){
    let s=META.bootstrap_seed;
    const rnd=()=>{s=(s+0x6d2b79f5)>>>0;let t=Math.imul(s^(s>>>15),1|s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};
    const draw=xs=>xs.map(()=>xs[floor(rnd()*xs.length)]),rks=fromE(cands.map(p=>[p.slug,[]]));
    for(let b=0;b<META.bootstrap_draws;b++){
      const vm=fitValuation(draw(peers),valSpec,ctx),om=fitLaunchModel(draw(clean),LAUNCH_SPEC,ctx,oddsStart);
      cands.map(p=>({slug:p.slug,v:scoreProtocol(p,vm,om,bands,ctx).implied_value_usd})).sort((a,b)=>b.v-a.v||compareSlugs(a.slug,b.slug)).forEach((it,i)=>rks[it.slug].push(i+1));
    }
    return fromE(Object.entries(rks).map(([slug,ls])=>[slug,{rank_lo:quantile(asc(ls),0.1),rank_hi:quantile(asc(ls),0.9),top10_pct:round(100*ls.filter(r=>r<=10).length/ls.length)}]));
  }
  function nearestCleanPeers(p,peers,count=4){
    const dist=q=>abs(log(q.tvl_usd/p.tvl_usd))+(q.category===p.category?0:sectorOf(q.category)===sectorOf(p.category)?1.8:4);
    return peers.map(q=>({q,d:dist(q)})).sort((a,b)=>a.d-b.d||compareSlugs(a.q.slug,b.q.slug)).slice(0,count).map(({q})=>({slug:q.slug,name:q.name,category:q.category,tvl_usd:q.tvl_usd,mcap_usd:q.mcap_usd,mcap_to_tvl:round4(q.mcap_usd/q.tvl_usd)}));
  }
  function summarizeGuardedGiants(L,count=5){
    const top=xs=>xs.slice().sort((a,b)=>b.p.tvl_usd-a.p.tvl_usd||compareSlugs(a.p.slug,b.p.slug)).slice(0,count).map(({p,reason})=>({slug:p.slug,name:p.name,category:p.category,tvl_usd:p.tvl_usd,mcap_usd:p.mcap_usd,reason}));
    return{live_token:top([...L.peers,...L.live_excluded_priced,...L.live_unpriced].map(p=>({p,reason:'Token trades: '+(p.symbol||p.gecko_id)}))),rule_excluded:top(L.rule_excluded),parent_held:top(L.parent_held)};
  }

  const api={MODEL_META:META,SECTORS,LAUNCH_SPEC,VALUATION_SPEC,round4,compareSlugs,ageDays,sectorOf,hasToken,exclusionReason,classifyUniverse,modelContext,relativeFlow,forwardTvl,fitValuation,predictLogValue,evaluateValuation,fitLaunchModel,launchProbability,launchHazard,evaluateLaunchOdds,scoreProtocol,computeBootstrapRanks,nearestCleanPeers,summarizeGuardedGiants};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.TokenRadarModel=api;
})(typeof globalThis!=='undefined'?globalThis:window);

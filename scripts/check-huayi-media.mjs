import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import vm from 'node:vm';
import {createServer} from 'vite';
import {mediaSpec,quota,pearVideoWarning} from '../../API开发/done-hub-local/media888/core.mjs';
import {generation} from '../../API开发/done-hub-local/media888/generation.mjs';
import {createCanvas} from '../../API开发/done-hub-local/media888/canvas.mjs';

const snapshot=(await import('../src/features/huayi/huayiFallbackModels.ts')).HUAYI_FALLBACK_MODELS.filter(m=>m.kind==='video');
function audit({live,pear,julian,other}){
  const groups={call:'按次',default:'默认',stable:'稳定特价',premium:'优质',special:'特价'};
  const changes=[];
  for(const m of live){
    try{
      const baseline=snapshot.find(x=>x.id===m.id);
      assert.ok(baseline,'新增规格，请补充离线快照');
      for(const k of ['min','max','resolution','refs','refTotal','ratios','videoModes','requiresImage','audioNeedsVisual'])
        assert.deepEqual(m[k],baseline[k],k+' 与画布快照不同');
      if(m.provider==='pear'){
        const r=pear.find(r=>r.model_id===m.raw&&r.channel_type===groups[m.id.split('/')[1]]);
        assert.ok(r?.resolutions.includes(m.resolution),'渠道或分辨率变化');
        assert.deepEqual([m.min,m.max],[Math.max(r.min_seconds,r.billing_detail?.minimum_seconds||0),r.max_seconds]);
        assert.ok(r.duration_is_range,'检查可选时长档位');
        assert.deepEqual(m.videoModes.slice().sort(),r.supported_modes.slice().sort());
        assert.deepEqual(m.ratios.slice().sort(),r.aspect_ratio.split(/[,，\s]+/).sort());
        const warning=pearVideoWarning({...m,referenceImage:r.reference_image,referenceTypes:r.reference_types},m);
        if(warning){
          if(m.raw==='magi-2'&&warning==='图片上限：目录 30，已配置 10'&&/10 张图/.test(r.description.zh))console.warn(m.id,warning);
          else throw Error(warning);
        }
      }else if(m.provider==='huayi'){
        const desc=julian.find(r=>r.model_name===m.raw)?.description;
        const [i,v,a]=m.refs;
        for(const token of [i+'图/'+v+'视频/'+a+'音频',m.min+'-'+m.max+'秒',m.resolution,'比例'+m.ratios.join('/')])
          assert.ok(desc?.includes(token),'矩链目录变更 '+token);
      }else{
        const desc=other.find(r=>r.model_name===m.id)?.description;
        assert.ok(desc&&desc===m.note,'888 渠道说明已变更');
        for(const token of [m.resolution,m.min+'–'+m.max+' 秒',m.refs[0]+' 张参考图',m.refs[2]+' 段参考音频',m.refs[1]?m.refs[1]+' 段参考视频':'不支持参考视频'])
          assert.ok(desc.includes(token),'888 规格变化 '+token);
      }
    }catch(e){changes.push(m.id+' '+e.message)}
  }
  assert.equal(changes.length,0,changes.join('\n'));
  return live;
}
const rows = process.argv[2]==='--live'?audit(JSON.parse(readFileSync(0,'utf8'))):!process.argv[2]?snapshot
 :JSON.parse(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/,'')).filter(m=>m.online);
assert.ok(rows.some(m=>m.kind==='video'),'缺少视频规格');
const models = rows.filter(m=>m.kind!=='text').map(m=>{
  const spec={...m, ...(m.kind==='image'?{size:m.sizes[0]}:{}),...(m.provider==='huayi'&&m.raw?.startsWith('seedance-2.5')?{provider:'julian'}:{})};
  if(m.kind==='video'&&m.provider==='pear')assert.deepEqual(m.refs,mediaSpec(spec).refs,m.id+' 目录与网关参考上限不同');
  return {...spec,...mediaSpec(spec)};
});
const storage={getItem:()=>null,setItem(){},removeItem(){}};
Object.defineProperty(globalThis,'localStorage',{value:storage});
globalThis.window={localStorage:storage,sessionStorage:storage,setTimeout,clearTimeout};
const vite=await createServer({configFile:false,envFile:false,resolve:{alias:{'@':path.resolve('src')}},
 server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true,include:[]},
 esbuild:{jsx:'automatic'},define:{'import.meta.env.VITE_API_BASE_URL':'"https://example.test"'}});
const load=name=>vite.ssrLoadModule('/src/'+name);
const canvas=createCanvas({store:{path:path.resolve('node_modules/.cache/huayi-test/test.db')}});
const sent=[];
const tx=generation({reserve(_t,_c,m,b){sent.push(structuredClone(b));return {job:{id:'mock'}}}});
const url=(n,ext)=>Array.from({length:n},(_,i)=>'https://example.test/'+i+'.'+ext);
const seen=new Set();
try {
 const {useSettingsStore:store}=await load('stores/settingsStore.ts');
 const {syncHuayiProvider}=await load('features/huayi/huayiProvider.ts');
 const reg=await load('features/canvas/models/registry.ts');
 const {browserAiGateway}=await load('features/canvas/infrastructure/browserAiGateway.ts');
 globalThis.fetch=async()=>Response.json({models:rows});
 await syncHuayiProvider(true);
 const p=store.getState().customApiProviders;
 globalThis.FileReader=class {
   async readAsDataURL(blob){
     this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
     this.onload();
   }
 };
 // 直接执行控件的分组和选中逻辑，避免仅验证配置列表而漏掉菜单的二次合并。
 const source=readFileSync('src/features/canvas/ui/ModelParamsControls.tsx','utf8');
 const compact=source.slice(source.indexOf('function getCompactModelDisplayName('),source.indexOf('const PANEL_MARGIN'));
 const groupCode=source.slice(source.indexOf('const modelGroups = useMemo('),source.indexOf('const isCompactTrigger ='));
 const options=source.slice(source.indexOf('modelGroups.map((group)'),source.indexOf('})}',source.indexOf('modelGroups.map((group)'))+2);
 const snippet=compact+groupCode+';result='+options;
 const sizeStart=source.indexOf('resolutionOptions.map((item)');
 const sizes=source.slice(sizeStart,source.indexOf('})}',sizeStart)+2);
 const sizeJs=ts.transpileModule('result='+sizes,{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;
 const js=ts.transpileModule(snippet,{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;
 for(const [kind,items] of [['image',reg.listImageModels(p)],['video',reg.listVideoModels(p)]]){
   if(!models.some(m=>m.kind===kind))continue;
   const providerModels=items.filter(x=>x.providerId==='custom-huayi');
   const clicked=[];
   const ctx={providerModels,expandDreaminaVersions:true,useMemo:fn=>fn(),React:{createElement:(type,props,...children)=>({type,props,children})},
     modelOptionClassName:'',getProviderLogoPath:()=>true,ProviderLogo:'logo',withJikBilling:(_,name)=>name,t:x=>x,
     selectedModel:providerModels[0],selectedResolution:providerModels[0].resolutions[0],
     onModelChange:(id,version)=>{
       assert.equal(version,undefined);
       const selected=providerModels.find(m=>m.id===id);
       const panel={...ctx,resolutionOptions:selected.resolutions,onResolutionChange:resolution=>
         clicked.push(selected.resolveRequest({resolution,referenceImageCount:0}).requestModel)};
       vm.runInNewContext(sizeJs,panel);
       for(const button of panel.result)button.props.onClick({stopPropagation(){}});
     },
     setOpenPanel(){}};
   vm.runInNewContext(js,ctx);
   const labels=Array.from(ctx.result,b=>b.children[1].children[0]);
   assert.equal(new Set(labels).size,labels.length);
   assert.deepEqual(labels.sort(),providerModels.map(m=>m.displayName).sort());
   for(const button of ctx.result)button.props.onClick({stopPropagation(){}});
   assert.deepEqual(clicked.sort(),models.filter(m=>m.kind===kind).map(m=>'custom-huayi/'+m.id).sort());
   console.log('PASS menu',kind,labels.length,'families',clicked.length,'sizes');
   const dreamina=(kind==='image'?reg.listImageModels:reg.listVideoModels)(p,{dreamina:true}).filter(m=>m.providerId==='dreamina');
   assert.equal(dreamina.length,1);
   const [model]=dreamina;
   const versions=model.extraParamsSchema.find(d=>d.key==='model_version').options;
   assert.equal(versions.length,kind==='image'?9:6);
   const labelCode=source.slice(source.indexOf('const currentVersion ='),source.indexOf('const selectedProviderName ='));
   const menu=ts.transpileModule(labelCode+snippet+'; label=selectedModelName;',{
     compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}
   }).outputText;
   for(const version of [undefined,...versions]){
     const selected=version??versions.find(v=>v.value===model.defaultExtraParams.model_version);
     const args=[];
     const state={...ctx,providerModels:dreamina,imageModels:dreamina,selectedModel:{...model,extraParamsSchema:[]},
       extraParams:{model_version:version?.value},onModelChange:(...values)=>args.push(values)};
     vm.runInNewContext(menu,state);
     assert.equal(state.label,selected.label);
     assert.equal(state.result.length,versions.length);
     const active=state.result.filter(b=>b.props.className.includes('bg-white/10'));
     assert.equal(active.length,1);
     assert.equal(active[0].children[1].children[0],selected.label);
     for(const button of state.result)button.props.onClick({stopPropagation(){}});
     assert.deepEqual(args,versions.map(v=>[model.id,v.value]));
   }
   console.log('PASS Dreamina menu, label and selection',kind,versions.length);
 }
 for(const model of [...reg.listImageModels(p),...reg.listVideoModels(p)].filter(x=>x.providerId==='custom-huayi')){
   for(const tier of model.resolutions){
     const {requestModel}=model.resolveRequest({referenceImageCount:1,resolution:tier.value});
     const id=requestModel.slice('custom-huayi/'.length);
     const m=models.find(row=>row.id===id);
     assert.ok(m,id);assert.ok(!seen.has(id),id);seen.add(id);
     const image=m.kind==='image';
     if(image) for(const [key,choices] of [['quality',m.imageParams?.quality],['output_format',m.imageParams?.outputFormat]]){
       assert.deepEqual(model.extraParamsSchema?.find(f=>f.key===key)?.options.map(o=>o.value),choices,id);
     }
     assert.equal(tier.value.toLowerCase(),(image?m.pixels:m.resolution).toLowerCase(),id);
     const quote=model.pricing.quote({resolution:tier.value});
     assert.equal(quote.amount,m.price/10000,id);
     assert.equal(quote.metadata.unit,({'秒':'second','张':'image','条':'run'})[m.unit],id);
     const [ni,nv,na]=m.refs;
     assert.equal(model.inputLimits.maxImages,ni,id);
     const modes=image?['image']:model.generationModes.map(x=>x.value);
     if(!image){
       assert.equal(model.minDurationSeconds,m.min,id);assert.equal(model.maxDurationSeconds,m.max,id);
       assert.equal(model.inputLimits.maxVideos,nv,id);assert.equal(model.inputLimits.maxAudios,na,id);
       const map={text2video:'text_to_video',image2video:'image_to_video',reference2video:'universal_reference',video2video:'video_edit'};
       const expected=(m.videoModes??['text2video','image2video','reference2video']).map(k=>map[k]);
       assert.deepEqual([...modes].sort(),expected.sort(),id+' 生成模式');
       if(m.ratios)assert.deepEqual(model.aspectRatios.map(o=>o.value),m.ratios,id);
     }
     const reserve=data=>tx.reserve({}, {}, m, data, 'test-123456');
     const base={model:id,prompt:'test',...(image?{size:m.size}:{ratio:'16:9',seconds:m.max,resolution:m.resolution,...(m.requiresImage?{images:url(1,'png')}:{})})};
     for(const ratio of model.aspectRatios) reserve({...base,[image?'size':'ratio']:ratio.value});
     const reject=params=>{const before=sent.length;assert.throws(()=>reserve({...base,...params}),id);assert.equal(sent.length,before)};
     reject({images:url(ni+1,'png')});reject({images:['http://example.test/a.jpg']});
     if(!image){
       reject({seconds:m.max+1});reject({seconds:m.min-1});reject({videos:url(nv+1,'mp4')});reject({audios:url(na+1,'mp3'),images:url(1,'png')});
       if(m.refTotal) reject({images:url(ni,'png'),audios:url(1,'mp3')});
       if(m.audioNeedsVisual)reject({audios:url(1,'mp3')});
       for(const {value:ratio} of model.aspectRatios)for(let seconds=m.min;seconds<=m.max;seconds++){
         const {body}=reserve({...base,seconds,ratio});
         assert.equal(Number(body.seconds),seconds,id);
         assert.equal(body.size??body.ratio,ratio,id);
       }
       if(m.provider==='pear'){
         if(m.requiresImage)reject({images:[]});
         if(modes.includes('universal_reference')){
           const refs={images:url(ni,'png'),videos:url(nv,'mp4'),audios:url(na,'mp3')};
           const {body}=reserve({...base,...refs,generation_mode:'universal_reference'});
           assert.equal(body.generation_mode,'reference2video',id);
           for(const [key,list] of Object.entries(refs))assert.deepEqual(body[key]??[],list,id);
           reject({...refs,generation_mode:'image_to_video'});
         }
         reject({generation_mode:'video_edit',videos:url(2,'mp4')});
       }
       for(let seconds=m.min;seconds<=m.max;seconds++){
         const amount=quota(m,seconds);
         const numerator=m.price*(m.unit==='秒'?seconds:1)*50;
         assert.ok(amount*7<=numerator&&(amount+1)*7>numerator,id+' 视频扣费超出标价或精度异常');
       }
     }
     for(const mode of modes){
       const mix=mode==='universal_reference';
       const images=url(image?ni:mix?2:mode==='image_to_video'?1:0,'png');
       const videos=url(mode==='video_edit'||(mix&&nv)?1:0,'mp4');
       const audios=url(mix&&na?1:0,'mp3');
       const extraParams=reg.buildProviderRuntimeExtraParams({providerId:model.providerId,providerApiKey:'offline-test',
          requestModel,mediaType:m.kind,extraParams:{...model.defaultExtraParams,video_generation_mode:mode,duration_seconds:m.max}});
       if(m.imageParams?.quality?.includes('high'))extraParams.quality='high';
       if(m.imageParams?.outputFormat?.includes('webp'))extraParams.output_format='webp';
       let calls=0;
       globalThis.fetch=async(target,init)=>{
         calls++;
         if(calls>1){
           const endpoint=new URL(target,'https://example.test').searchParams.get('url');
           assert.equal(init.method??'GET','GET');
           assert.equal(init.headers.Authorization,'Bearer offline-test');
           if(calls===2){
             assert.equal(endpoint,'https://example.test/v1/videos/vid_demo');
             return Response.json({id:'vid_demo',status:'completed',url:'/v1/videos/vid_demo/content'});
           }
           assert.equal(endpoint,'https://example.test/v1/videos/vid_demo/content');
           return new Response('video',{headers:{'Content-Type':'video/mp4'}});
         }
         const u=new URL(target,'https://example.test');
         assert.equal(u.searchParams.get('url')||u.href,'https://example.test/v1/'+(image?'images/generations':'videos'));
         const data=JSON.parse(init.body);
         assert.equal(data.model,id);
         const {body}=reserve(image?canvas.imageBody(data,m):canvas.videoBody(data,m));
         assert.equal(body.model,['pear','julian'].includes(m.provider)?m.raw:id);
         if(image){
           assert.equal(body.quality,extraParams.quality,id);
           assert.equal(body.output_format,extraParams.output_format,id);
         }
         assert.deepEqual(body.images||[],images);assert.deepEqual(body.videos||[],videos);assert.deepEqual(body.audios||[],audios);
         if(!image){
           assert.equal(body.resolution,m.resolution);assert.equal(Number(body.seconds),m.max);
           assert.equal(m.format==='c3'?body.size:body.ratio,'16:9');
           if(m.provider==='pear')assert.equal(body.generation_mode,({text_to_video:'text2video',image_to_video:'image2video',universal_reference:'reference2video',video_edit:'video2video'})[mode]);
         }
         return Response.json(image?{data:[{url:'https://example.test/out.png'}]}:{id:'vid_demo',status:'queued'});
       };
       const result=await browserAiGateway.generateImage({model:requestModel,prompt:'test',size:tier.value,aspectRatio:image?m.size:'16:9',
          referenceImages:images,referenceVideos:videos,referenceAudios:audios,extraParams});
       assert.equal(calls,image?1:3);
       if(!image)assert.equal(result,'data:video/mp4;base64,dmlkZW8=');
     }
     console.log('PASS',id,modes.join(','),m.refs.join('/'));
   }
 }
 assert.deepEqual([...seen].sort(),models.map(m=>m.id).sort());
 console.log('PASS',seen.size,'media IDs,',sent.length,'simulated requests');
}finally{await vite.close()}

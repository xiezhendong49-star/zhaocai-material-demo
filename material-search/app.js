
(() => {
  'use strict';

  const seed = window.DemoSeed;
  const catalog = window.MaterialCatalog;
  const params = new URLSearchParams(location.search);
  const isEnglish = seed?.market === 'global';
  const sampleOnly = catalog?.sampleOnly === true;
  const uiText = (zh,en) => isEnglish ? en : zh;
  const currency = uiText('¥','$');
  const storagePrefix = uiText('material-search-demo:','material-search-demo:en:');
  const noMatchSuffix = uiText('（当前条件下无匹配）',' (no matches with the current filters)');
  const isFinishField = (name) => name === '处理面' || /^(?:(?:surface )?finish(?:es)?|surface treatment)$/i.test(name || '');
  const minimumSkeletonMs = 800;
  const colorDebounceMs = 700;
  const $ = (id) => document.getElementById(id);
  const stickySearchBar=document.querySelector('.toolbar');
  if (!seed || !catalog) {
    $('result-skeleton').hidden = true;
    $('results').setAttribute('aria-busy','false');
    $('result-state').hidden = false;
    $('result-state').textContent = uiText('Demo 数据加载失败，请重新打开页面。','The demo could not load its data. Reload the page to try again.');
    return;
  }

  const state = {
    query: params.get('q') || '',
    categoryId: '',
    brands: [], colors: [], specs: {},
    priceMin: '', priceMax: '', origin: '',
    newMaterials: [], serviceAreas: [], sort: 'default', page: 1
  };
  const getStored = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(storagePrefix + key)) ?? fallback; }
    catch { return fallback; }
  };
  const store = (key, value) => {
    try { localStorage.setItem(storagePrefix + key, JSON.stringify(value)); } catch {}
  };

  const favorites = new Set(getStored('brand-favorites', []).map(String));
  let recent = getStored('brand-recent', []).map(String);
  let panel = '';
  let restorePanelFocus = '';
  let panelFrame = 0;
  let mobileOpen = false;
  let loading = 'skeleton';
  let displayedScope;
  let error = null;
  let hasNext = false;
  let items = [];
  let demoVerified = false;
  let priceOrder = 'default';
  const batchButton = $('batch-collect');
  const selectedMaterials = new Map();
  let batchFeedbackTimer;
  let source = '';
  let filterNotice = '';
  let filterNoticeTimer;
  let controller;
  let serial = 0;
  let facets = { categories: [], colors: [], brands: [], fields: [], newMaterials: [], serviceAreas: [] };
  let facetCategoryId = '';
  let detailObserver;
  const enlarged = new Set();
  const openSpecFields = new Set();
  const specQueries = new Map();
  const categories = new Map();
  const labels = new Map();
  const price = { min: state.priceMin, max: state.priceMax, error: '' };
  const preferredColors = uiText(
    ['白色系','灰色系','黑色系','米黄色系','黄色系','绿色系','蓝色系'],
    ['White','Gray','Black','Beige','Yellow','Green','Blue']
  );

  const asId = (id) => String(id ?? '');
  const escape = (text) => asId(text).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const list = (value) => Array.isArray(value) ? value : [];
  const hasPrices = !isEnglish || list(seed.defaultItems).some((item)=>Number(item.priceMin)>0 || Number(item.priceMax)>0);
  function index(listing) {
    for (const item of list(listing)) {
      const id = asId(item.id);
      categories.set(id, item);
      labels.set(id, item.label);
      index(item.children);
    }
  }
  function rememberOptions(options) {
    for (const option of list(options)) labels.set(asId(option.id), option.label);
  }
  index(seed.tree);
  for (const options of [seed.brandDirectory, seed.colors, seed.newMaterials, seed.serviceAreas, seed.fieldDirectory]) {
    rememberOptions(options);
  }
  function labelFor(id) { return labels.get(asId(id)) || uiText('已选条件','Selected filter'); }
  function rememberFacets(data) {
    for (const options of Object.values(data)) rememberOptions(options);
    for (const field of list(data.fields)) rememberOptions(field.options);
  }
  function action(name, text, extra='') {
    return '<button type="button" class="text-link" data-action="' + name + '" ' + extra + '>' + escape(text) + '</button>';
  }

  function activeCount() {
    return Number(Boolean(state.categoryId)) + Number(Boolean(state.origin)) +
      Number(state.priceMin !== '' || state.priceMax !== '') +
      state.brands.length + state.colors.length + state.newMaterials.length + state.serviceAreas.length +
      Object.values(state.specs).reduce((sum, values) => sum + values.length, 0);
  }
  function choice(option, selected, actionName, field='', radio=false) {
    const id = asId(option.id);
    const disabled = option.available === false && !selected;
    const why = disabled ? noMatchSuffix : '';
    const focusKey = actionName+':'+field+':'+id;
    return '<button type="button" class="choice" role="'+(radio?'radio':'checkbox')+
      '" aria-checked="'+selected+'" data-action="'+actionName+'" data-id="'+escape(id)+
      '" data-field="'+escape(field)+'" data-focus-key="'+escape(focusKey)+'" title="'+escape(option.label+why)+'" '+
      (disabled?'disabled':'')+'><span class="choice-mark" aria-hidden="true">'+
      (selected&&!radio?'✓':'')+'</span><span>'+escape(option.label)+'</span></button>';
  }
  function limitedColors() {
    const colors = list(facets.colors);
    const ordered = preferredColors.map((name) => colors.find((c) =>
      c.label === name || (isEnglish && c.label?.toLowerCase().replace(/(?: color)? series$/,'') === name.toLowerCase())
    )).filter(Boolean);
    return [...ordered, ...colors.filter((c) => !ordered.includes(c))].slice(0,7);
  }
  function recentBrands() {
    const candidates = new Map(list(facets.brands).map((brand) => [asId(brand.id),brand]));
    return recent.map((id) => candidates.get(id)).filter((item) => item && item.available!==false).slice(0,4);
  }
  function brandFilterMarkup() {
    const history = recentBrands();
    const recentCaption = history.length ? '<span class="recent-brand-caption" aria-hidden="true">'+uiText('最近使用','Recently used')+'</span>' : '';
    const shortcuts = history.length ? '<div class="option-grid recent-brand-shortcuts" role="group" aria-label="'+
      uiText('最近使用的品牌','Recently used brands')+'">'+
      history.map(brand => choice(brand,state.brands.includes(asId(brand.id)),'brand')).join('')+'</div>' : '';
    return '<section class="filter-section"><div class="filter-head"><h2>'+uiText('品牌','Brand')+'</h2>'+recentCaption+
      '</div><div class="brand-box"><button type="button" class="brand-opener" data-action="panel-brands" data-focus-key="panel-brands">'+
      '<span class="brand-label">'+uiText('选择品牌','Select brands')+'</span><span class="caret" aria-hidden="true"></span></button></div>'+
      shortcuts+'</section>';
  }
  function fold(id,title,inner,professional=false) {
    const isOpen = (professional?openSpecFields:enlarged).has(id);
    return '<section class="filter-fold"><button type="button" class="filter-fold-heading" data-action="'+(professional?'spec-fold':'fold')+'" data-id="'+escape(id)+
      '" data-focus-key="fold::'+escape(id)+'" aria-expanded="'+isOpen+'">'+escape(title)+'<span class="caret '+
      (isOpen?'up':'')+'" aria-hidden="true"></span></button>'+
      (isOpen ? '<div class="fold-options">'+inner+'</div>' : '')+'</section>';
  }
  function specOptionsMarkup(field) {
    const id = asId(field.id);
    const keyword = (specQueries.get(id) || '').trim().toLowerCase();
    const options = list(field.options).filter((option)=>asId(option.label).toLowerCase().includes(keyword));
    return options.length?options.map(
      (option) => choice(option,list(state.specs[id]).includes(asId(option.id)),'spec',id)
    ).join(''):'<p class="inline-empty">'+uiText('没有匹配的选项','No matching options')+'</p>';
  }
  function fieldMarkup(field) {
    const id = asId(field.id);
    const key = escape(id);
    const label = escape(field.label);
    if (!openSpecFields.has(id)) return fold(id,field.label,'',true);
    if (field.options === null) {
      const note = sampleOnly ? uiText('样本未保存这些选项。','These options are not in the sample data.') : uiText('暂时无法加载筛选选项。','Could not load filter options.');
      return fold(id,field.label,'<p class="inline-empty">'+note+'</p>',true);
    }
    return fold(id,field.label,
      '<div class="spec-search"><span class="search-icon" aria-hidden="true"></span>'+
      '<input type="search" class="spec-search-input" data-spec-search="'+key+'" data-focus-key="spec-search::'+key+
      '" autocomplete="off" aria-label="'+uiText('搜索','Search ')+label+'" placeholder="'+uiText('搜索','Search')+'" value="'+escape(specQueries.get(id))+'"></div>'+
      '<div class="spec-options option-grid" data-spec-options="'+key+'" data-focus-key="spec-options::'+key+
      '" role="group" aria-label="'+label+uiText('选项',' options')+'" tabindex="0">'+specOptionsMarkup(field)+'</div>',true);
  }
  function swatch(c) {
    const id=asId(c.id);
    const asset=c.icon || list(seed.colors).find((s)=>asId(s.id)===id)?.icon;
    const selected=state.colors.includes(id);
    const disabled=c.available===false && !selected;
    return '<button type="button" class="swatch" aria-label="'+escape(c.label)+'" aria-pressed="'+selected+
      '" title="'+escape(c.label+(disabled?noMatchSuffix:''))+'" data-action="color" data-id="'+escape(id)+
      '" data-focus-key="color::'+escape(id)+'" '+(disabled?'disabled':'')+'>'+(asset?'<img src="'+escape(asset)+'" alt="">':escape(c.label.slice(0,1)))+'</button>';
  }
  function optionFold(key,title,options) {
    const values=list(options);
    return fold(key,title,values.length
      ? '<div class="option-list">'+values.map((v)=>choice(v,state[key].includes(asId(v.id)),key)).join('')+'</div>'
      : '<p class="inline-hint">'+uiText('当前范围暂未返回可验证的选项','No options are available in this selection')+'</p>');
  }
  function sidebarMarkup() {
    const cat = categories.get(state.categoryId);
    const alt = cat?.label || labelFor(state.categoryId);
    const icon = cat?.icon ? '<img class="category-icon" src="'+escape(cat.icon)+'" alt="">' :
      '<svg class="category-icon" aria-hidden="true" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor"><rect x="3" y="3" width="14" height="14" rx="2"/><path d="M3 10h14M10 3v14"/></svg>';
    const categoryPending = state.categoryId && facetCategoryId !== state.categoryId;
    const prop = state.categoryId && !categoryPending
      ? list(facets.fields).filter((field)=>field.options === null || list(field.options).length) : [];
    const primary = [...prop].sort((x,y)=>isFinishField(y.label)-isFinishField(x.label));
    const minPrice = uiText('最低价','Min');
    const maxPrice = uiText('最高价','Max');
    const applyPrice = uiText('确认价格筛选','Apply price filter');
    const originLabel = '国产/进口品牌';
    return '<section class="filter-section"><div class="filter-head"><h2>'+uiText('分类','Category')+'</h2></div>'+
      '<div class="category-box '+(state.categoryId?'active':'')+'"><button type="button" class="category-opener" data-action="panel-category" data-focus-key="panel-category">'+
      icon+'<span class="category-label">'+escape(state.categoryId?alt:uiText('全部分类','All categories'))+'</span><span class="caret" aria-hidden="true"></span></button>'+
      (state.categoryId?'<button type="button" class="category-clear" data-action="remove-category" aria-label="'+uiText('清除分类','Clear category')+'">×</button>':'')+'</div></section>'+
      (categoryPending && loading?'<div class="field-skeleton" aria-hidden="true"><span></span><span></span></div>':'')+
      primary.map(fieldMarkup).join('')+
      '<section class="filter-section"><div class="filter-head"><h2>'+uiText('色系','Color')+'</h2>'+
      (list(facets.colors).length>7?action('panel-colors',uiText('更多色系','More colors'),'data-focus-key="panel-colors"'):'')+
      '</div><div class="swatches">'+limitedColors().map(swatch).join('')+'</div></section>'+
      brandFilterMarkup()+
      (hasPrices?'<section class="filter-section"><div class="filter-head"><h2>'+uiText('价格','Price')+'</h2></div>'+
      '<form class="price-form" id="price-form"><input type="number" min="0" step="any" aria-label="'+uiText('最低价','Minimum price')+'" id="min-price" data-focus-key="min-price" placeholder="'+minPrice+'" value="'+escape(price.min)+'"><span aria-hidden="true">–</span>'+
      '<input type="number" min="0" step="any" aria-label="'+uiText('最高价','Maximum price')+'" id="max-price" data-focus-key="max-price" placeholder="'+maxPrice+'" value="'+escape(price.max)+'">'+
      '<button class="price-apply" type="submit" data-focus-key="price-apply" aria-label="'+applyPrice+'" title="'+applyPrice+'">'+
      '<svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.25 8 3 3 6.5-6.5"/></svg></button></form>'+
      (price.error?'<p class="price-error" role="alert">'+escape(price.error)+'</p>':'')+'</section>':'')+
      (isEnglish?'':'<section class="filter-section"><div class="filter-head"><h2>'+originLabel+'</h2></div><div class="option-grid" role="radiogroup" aria-label="'+originLabel+'">'+
      choice({id:'1',label:'国产'},state.origin==='1','origin','',true)+
      choice({id:'2',label:'进口'},state.origin==='2','origin','',true)+'</div></section>')+
      (!isEnglish || list(facets.newMaterials).length?optionFold('newMaterials',uiText('新材料','Sustainability'),facets.newMaterials):'')+
      (!isEnglish || list(facets.serviceAreas).length?optionFold('serviceAreas',uiText('服务区域','Service area'),facets.serviceAreas):'');
  }

  function setPanel(type,focusKey='') {
    if (!window.MaterialPanels) return;
    if (panel===type) return closePanel();
    restorePanelFocus = focusKey;
    panel=type;
    window.MaterialPanels.reset?.(type);
    syncPanelTriggers();
    renderPanel();
    const popover=$('filter-popover');
    (popover.querySelector('input[type="search"]') || popover.querySelector('.fp-close'))?.focus({preventScroll:true});
  }
  function closePanel(returnFocus=true) {
    if (!panel) return;
    const trigger=panelTrigger();
    panel='';
    const popover=$('filter-popover');
    popover.hidden=true;
    popover.replaceChildren();
    syncPanelTriggers();
    if (returnFocus) trigger?.focus({preventScroll:true});
  }
  function panelTrigger() {
    return $('sidebar').querySelector('[data-focus-key="'+CSS.escape(restorePanelFocus)+'"]');
  }
  function syncPanelTriggers() {
    for (const trigger of $('sidebar').querySelectorAll('[data-action^="panel-"]')) {
      trigger.setAttribute('aria-controls','filter-popover');
      trigger.setAttribute('aria-expanded',String(panel!=='' && trigger.dataset.focusKey===restorePanelFocus));
    }
  }
  function positionPanel() {
    if (!panel) return;
    const trigger=panelTrigger();
    if (!trigger) return closePanel(false);
    const anchor=trigger.getBoundingClientRect();
    const rail=$('sidebar').getBoundingClientRect();
    const width=document.documentElement.clientWidth;
    const height=document.documentElement.clientHeight;
    if (anchor.bottom<=Math.max(0,rail.top) || anchor.top>=Math.min(rail.bottom,height)) {
      closePanel(false);
      return;
    }
    const popover=$('filter-popover');
    const edge=12;
    const narrow=matchMedia('(max-width:620px)').matches;
    const left=narrow?edge:Math.ceil(rail.right+10);
    const available=width-left-edge;
    const paired=panel==='category' && available>=640 && !narrow;
    const preferred={category:paired?(isEnglish?892:832):isEnglish?608:540,brands:isEnglish?530:470,fields:410,colors:366}[panel];
    const widthLimit=width<1080 && !paired ? Math.max(345,available-92) : available;
    const panelWidth=narrow?available:Math.min(preferred,available,widthLimit);
    popover.classList.toggle('filter-popover-paired',paired);
    popover.style.width=Math.floor(panelWidth)+'px';
    popover.style.left=left+'px';
    if (stickySearchBar && !narrow) {
      const searchBottom=Math.ceil(stickySearchBar.getBoundingClientRect().bottom);
      const minimumPanelHeight=240;
      const top=Math.max(edge,Math.min(searchBottom+5,height-edge-minimumPanelHeight));
      popover.style.maxHeight=(height-top-edge)+'px';
      popover.style.top=top+'px';
      return;
    }
    popover.style.maxHeight='';
    const top=Math.min(anchor.top,height-edge-popover.offsetHeight);
    popover.style.top=Math.max(edge,Math.floor(top))+'px';
  }
  function queuePanelPosition() {
    if (!panel || panelFrame) return;
    panelFrame=requestAnimationFrame(()=>{
      panelFrame=0;
      positionPanel();
    });
  }
  function renderPanel() {
    if (!panel) return;
    const host=$('filter-popover');
    const categoryScope=panel==='category' ? snapshot() : null;
    let sharedRootRequest;
    function panelChildren(id) {
      if (!categoryScope) return getChildren(id);
      if (id != null) return catalog.categories(categoryScope,id);
      sharedRootRequest ??= catalog.categories(categoryScope,null).catch(error=>{
        sharedRootRequest=null;
        throw error;
      });
      return sharedRootRequest;
    }
    const context={state,facets,seed,favorites,recent,pickCategory,pickField,toggleBrand,
      toggleFavorite,removeRecent,clearRecent,clearSelectedBrands,
      toggleColor:(id)=>toggleFilter('colors',id),close:()=>closePanel(),
      categorySearchScoped:categoryScope && catalog.hasCategoryScope(categoryScope),
      matchingCategories:categoryScope && !categoryScope.categoryId ? catalog.exactCategoryPaths(categoryScope.query) : [],
      getChildren:panelChildren};
    host.replaceChildren(window.MaterialPanels.render(panel,context));
    host.hidden=false;
    positionPanel();
  }
  async function getChildren(id) {
    return catalog.categories(snapshot(),id);
  }
  function setNavigationLoading(active) {
    $('sidebar-loading').hidden=!active;
    $('sidebar').setAttribute('aria-busy',String(active));
  }
  function renderSidebar() {
    const host=$('sidebar');
    const focused=host.contains(document.activeElement)?document.activeElement:null;
    const focusKey=focused?.dataset.focusKey;
    const start=focused instanceof HTMLInputElement && focused.type==='search'?focused.selectionStart:null;
    const scrollTop=host.scrollTop;
    const specScroll=new Map([...host.querySelectorAll('[data-spec-options]')].map(node=>[node.dataset.specOptions,node.scrollTop]));
    $('stage').classList.toggle('show-mobile',mobileOpen);
    $('mobile-filter').setAttribute('aria-expanded',String(mobileOpen));
    host.innerHTML=sidebarMarkup();
    host.scrollTop=scrollTop;
    for (const node of host.querySelectorAll('[data-spec-options]')) node.scrollTop=specScroll.get(node.dataset.specOptions) || 0;
    syncPanelTriggers();
    if (focusKey) {
      const focus=host.querySelector('[data-focus-key="'+CSS.escape(focusKey)+'"]');
      focus?.focus({preventScroll:true});
      if (start!==null && focus instanceof HTMLInputElement && focus.type==='search') focus.setSelectionRange(start,start);
    }
    renderPanel();
  }

  function markChip(type,id,value,field='') {
    return '<button type="button" class="chip" data-remove="'+type+'" data-id="'+escape(id)+'" data-field="'+escape(field)+
      '" aria-label="'+uiText('移除 ','Remove ')+escape(value)+'"><span>'+escape(value)+'</span><span aria-hidden="true">×</span></button>';
  }
  function renderChips() {
    const chips=[];
    for (const [key,zh,en] of [['brands','品牌','Brand'],['colors','色系','Color'],['newMaterials','新材料','Sustainability'],['serviceAreas','服务区域','Service area']]) {
      for (const id of state[key]) chips.push(markChip(key,id,uiText(zh,en)+' · '+labelFor(id)));
    }
    for (const [id,values] of Object.entries(state.specs)) {
      for (const value of values) chips.push(markChip('spec',value,labelFor(id)+' · '+labelFor(value),id));
    }
    if (state.priceMin!=='' || state.priceMax!=='') {
      const value=state.priceMin==='' ? uiText('¥'+state.priceMax+' 以内','Up to $'+state.priceMax) :
        state.priceMax==='' ? uiText('¥'+state.priceMin+' 起','From $'+state.priceMin) :
        currency+state.priceMin+'–'+uiText('','$')+state.priceMax;
      chips.push(markChip('price','',value));
    }
    if (state.origin) chips.push(markChip('origin',state.origin,state.origin==='1'?uiText('国产','Domestic'):uiText('进口','Imported')));
    const host=$('selection');
    host.hidden=!chips.length;
    host.innerHTML=chips.length?'<div class="selection-head"><h2>'+uiText('已选筛选','Selected filters')+'</h2>'+
      (chips.length>1 || state.categoryId?'<button type="button" class="text-link" data-remove="all">'+uiText('清除','Clear')+'</button>':'')+
      '</div><div class="selection-chips">'+chips.join('')+'</div>':'';
    queuePanelPosition();
  }
  function detailLink(item) {
    if (isEnglish) return item.detailUrl || '';
    return item.spuId ? 'https://www.idea-fusion.com/material/details?id='+encodeURIComponent(item.spuId)+'&skuId='+encodeURIComponent(item.skuId) : '';
  }
  function displayCategory(item) {
    return list(item.categoryPath).at(-1)?.label || '';
  }
  function positivePrice(value) {
    const amount=Number(value);
    return Number.isFinite(amount) && amount>0 ? amount : null;
  }
  function publicPrice(item) {
    return item.priceLocked ? null : (positivePrice(item.priceMin) ?? positivePrice(item.priceMax));
  }
  function displayPrice(item) {
    const amount=publicPrice(item);
    if (!demoVerified && (amount!==null || item.priceLocked)) {
      return {text:uiText('认证查看价格','Verify to view price'),locked:true};
    }
    if (amount===null) {
      return {text:item.priceLocked?uiText('暂无公开报价','No public quote'):'',locked:Boolean(item.priceLocked)};
    }
    const format=value=>value.toLocaleString(uiText('zh-CN','en-US'),{useGrouping:false,maximumFractionDigits:2});
    const max=positivePrice(item.priceMax);
    return {text:currency+format(amount)+(max!==null && max>amount ? '–'+uiText('','$')+format(max) : ''),locked:false};
  }
  function canSortDemoPrices() {
    return demoVerified && !loading && !error && !hasNext && matchesDisplayedScope() &&
      items.some(item=>publicPrice(item)!==null);
  }
  function compareDemoPrices(a,b) {
    const left=publicPrice(a), right=publicPrice(b);
    if (left===null) return right===null?0:1;
    if (right===null) return -1;
    return priceOrder==='priceAsc'?left-right:right-left;
  }
  function renderDemoPrices() {
    renderCards();
    if (controller && !loading) hydrateCategories(serial,controller.signal);
    updateResultState();
  }
  function photoButton(item) {
    const image=item.image?'<img '+(Number(item.renderIndex)<4?'fetchpriority="high"':'loading="lazy"')+' decoding="async" src="'+escape(item.image)+'" alt="'+escape(item.name)+'">':'';
    const url=detailLink(item);
    return url?'<a class="card-photo" href="'+escape(url)+'" target="_blank" rel="noopener noreferrer" aria-label="'+uiText('查看 '+escape(item.name)+' 的详情','View details for '+escape(item.name))+'">'+image+'</a>'
      :'<div class="card-photo" aria-label="'+escape(item.name)+'">'+image+'</div>';
  }
  function infoMarkup(item) {
    const brand=[item.brand,item.series].filter(Boolean).join(' · ');
    const category=displayCategory(item);
    const amount=displayPrice(item);
    return '<h2 class="card-name" title="'+escape(item.name)+'">'+escape(item.name)+'</h2>'+
      '<p class="card-brand" title="'+escape(brand)+'">'+escape(brand)+'</p><p class="card-model" title="'+escape(item.model)+'">'+
      (item.model?uiText('型号 ','Model ')+escape(item.model):'')+'</p><div class="card-meta">'+
      (amount.text?'<span class="card-price '+(amount.locked?'locked':'')+'">'+escape(amount.text)+'</span>':'')+
      (category?'<span class="card-category" title="'+escape(category)+'">'+escape(category)+'</span>':'')+'</div>';
  }
  function renderBatchActions() {
    if (!batchButton) return;
    const count=selectedMaterials.size;
    batchButton.disabled=!count;
    batchButton.textContent=count?uiText('批量收藏（'+count+'）','Save selected ('+count+')'):uiText('批量收藏','Save selected');
    $('batch-clear').hidden=!count;
  }
  function clearBatchSelection() {
    if (!selectedMaterials.size) return;
    selectedMaterials.clear();
    for (const checkbox of $('gallery').querySelectorAll('.card-check-input:checked')) checkbox.checked=false;
    renderBatchActions();
  }
  function openBatchDialog() {
    if (!selectedMaterials.size) return;
    closePanel(false);
    const count=selectedMaterials.size;
    $('batch-summary').textContent=uiText('已选择 '+count+' 件物料',count+(count===1?' material selected':' materials selected'));
    const choices=[...selectedMaterials.values()].map((item)=>{
      const entry=document.createElement('li');
      entry.textContent=[item.name,item.brand,item.model].filter(Boolean).join(' · ');
      return entry;
    });
    $('batch-preview').replaceChildren(...choices);
    $('batch-dialog').showModal();
  }
  function saveBatchSelection(event) {
    event.preventDefault();
    if (!selectedMaterials.size) return;
    const saved=new Set(list(getStored('material-favorites',[])).map(asId));
    const previousCount=saved.size;
    for (const id of selectedMaterials.keys()) saved.add(id);
    try {
      localStorage.setItem(storagePrefix+'material-favorites',JSON.stringify([...saved]));
    } catch {
      $('batch-summary').textContent=uiText('收藏暂时无法保存，请重试。','Could not save your selection. Try again.');
      $('batch-summary').setAttribute('aria-live','polite');
      return;
    }
    const added=saved.size-previousCount;
    const feedback=$('batch-feedback');
    const alreadyMessage=added<selectedMaterials.size?uiText('，其余已收藏',' The rest were already saved.'):'';
    clearBatchSelection();
    $('batch-dialog').close();
    $('search-input').focus({preventScroll:true});
    clearTimeout(batchFeedbackTimer);
    feedback.hidden=false;
    feedback.textContent=added
      ? uiText('已收藏 '+added+' 件物料'+alreadyMessage,'Saved '+added+(added===1?' material.':' materials.')+alreadyMessage)
      : uiText('所选物料已在我的收藏中','The selected materials are already in your favorites.');
    batchFeedbackTimer=setTimeout(()=>{feedback.hidden=true;},4000);
  }
  function renderCards(animateNew=false) {
    const host=$('gallery');
    const previous=animateNew?new Set([...host.children].map(card=>card.dataset.sku)):null;
    const displayItems=priceOrder==='default'?items:[...items].sort(compareDemoPrices);
    host.innerHTML=displayItems.map((item,i)=>{
      const enters=previous && !previous.has(item.skuId);
      const choice=batchButton && item.skuId?'<label class="card-check"><input class="card-check-input" type="checkbox" data-select-sku="'+
        escape(item.skuId)+'" aria-label="'+uiText('选择 ','Select ')+escape(item.name)+'"'+(selectedMaterials.has(item.skuId)?' checked':'')+'></label>':'';
      return '<article class="card'+(enters?' card-new':'')+'" data-sku="'+escape(item.skuId)+'">'+
        photoButton({...item,renderIndex:i})+choice+'<div class="card-info">'+infoMarkup(item)+'</div></article>';
    }).join('');
  }
  function matchesDisplayedScope() {
    return displayedScope?.query===state.query && displayedScope?.categoryId===state.categoryId;
  }
  function updateResultProgress() {
    const progress=$('progress');
    let text='';
    let overlay=false;
    if (loading==='retain') {
      text=uiText('筛选中…','Applying filters…');
      overlay=true;
    } else if (!loading && !error && matchesDisplayedScope() && items.length) {
      text=filterNotice;
      overlay=Boolean(text);
      if (!text && (source==='archive' || sampleOnly)) text=uiText('真实物料样本预览','Previewing real material samples');
    }
    progress.classList.toggle('progress-overlay',overlay);
    progress.textContent=text;
    progress.hidden=!text;
  }
  function updateResultState() {
    $('demo-price-sort').hidden=!canSortDemoPrices();
    $('sort-select').value=priceOrder;
    const box=$('result-state');
    const current=matchesDisplayedScope() && items.length>0;
    const results=$('results');
    results.dataset.loading=loading;
    results.setAttribute('aria-busy',String(Boolean(loading)));
    const gallery=$('gallery');
    gallery.hidden=!current || loading==='skeleton';
    if (batchButton) {
      for (const checkbox of gallery.querySelectorAll('.card-check-input')) checkbox.disabled=loading==='retain';
    }
    $('result-skeleton').hidden=loading!=='skeleton' && loading!=='more';
    updateResultProgress();
    if (loading) {
      box.hidden=true;
    } else if (error) {
      box.hidden=false;
      box.innerHTML=sampleOnly
        ? '<div><h2>'+uiText('样本未覆盖当前条件','These filters are outside the saved samples')+'</h2><p>'+
          uiText('可以试试搜索「水墨」「MY27-1」，或直接选择「石材」「砖」「墙纸」。','Try searching “Marble” or “Sunon” in the saved samples.')+'</p></div>'
        : '<div><h2>'+uiText('搜索暂时未完成','Search could not be completed')+'</h2><p>'+
        uiText('保留了关键词和筛选，可以重新查询。','Try again with the same search and filters.')+
        '</p><button class="soft-button" data-command="retry">'+uiText('重试','Retry')+'</button></div>';
    } else if (!current) {
      box.hidden=false;
      box.innerHTML='<div><h2>'+ (activeCount()?uiText('没有符合当前条件的物料','No materials match these filters'):uiText('没有找到匹配的物料','No matching materials')) +'</h2>'+
        '<p>'+ (activeCount()?uiText('可以撤销一个已选条件，或清除筛选后继续搜索。','Remove a selected filter or clear the filters to see more results.'):
          uiText('可以换一个物料名称、品牌或型号试试。','Try a different material name, brand, or model.')) +'</p>'+
        '<div class="state-actions">'+(activeCount()?'<button class="soft-button" data-command="clear">'+uiText('清除筛选','Clear filters')+'</button>':'')+
        '<button class="soft-button" data-command="edit">'+uiText('修改关键词','Edit search')+'</button></div></div>';
    } else {
      box.hidden=true;
    }
    $('load-bar').hidden=!hasNext || Boolean(loading || error);
    const pendingMessage={more:uiText('正在加载更多物料','Loading more materials'),skeleton:uiText('正在加载物料','Loading materials'),retain:uiText('筛选中','Applying filters')}[loading];
    $('announcement').textContent=pendingMessage || (error?uiText('搜索失败','Search failed'):current?(filterNotice||uiText('物料结果已更新','Material results updated')):uiText('没有匹配物料','No matching materials'));
  }
  function snapshot() {
    return structuredClone(state);
  }
  function waitForRefresh(ms,signal) {
    return new Promise((resolve)=>{
      const done=()=>{
        signal.removeEventListener('abort',cancel);
        resolve();
      };
      const timer=setTimeout(done,ms);
      function cancel() {
        clearTimeout(timer);
        done();
      }
      signal.addEventListener('abort',cancel,{once:true});
    });
  }
  async function hydrateCategories(epoch,signal) {
    detailObserver?.disconnect();
    if (!catalog.getDetails || signal?.aborted) return;
    const todo = new Map(items.filter((item)=>item.spuId && !list(item.categoryPath).length).map((item)=>[item.skuId,item]));
    if (!todo.size) return;
    const enrich = async (item) => {
      try {
        const full=await catalog.getDetails(item,{signal});
        if (epoch!==serial || signal?.aborted || !list(full?.categoryPath).length) return;
        const idx=items.findIndex((data)=>data.skuId===item.skuId);
        if (idx<0) return;
        items[idx]={...items[idx],categoryId:full.categoryId,categoryPath:full.categoryPath};
        const card=$('gallery').querySelector('[data-sku="'+CSS.escape(item.skuId)+'"] .card-info');
        if (card) card.innerHTML=infoMarkup(items[idx]);
      } catch {}
    };
    const queue=[];
    let running=0;
    function runQueue() {
      while (running<2 && queue.length && epoch===serial && !signal?.aborted) {
        running++;
        enrich(queue.shift()).finally(()=>{ running--; runQueue(); });
      }
    }
    detailObserver=new IntersectionObserver((entries,obs)=>{
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        obs.unobserve(entry.target);
        const item=todo.get(entry.target.dataset.sku);
        if (item) queue.push(item);
      }
      runQueue();
    },{rootMargin:'80px 0px'});
    for (const item of todo.values()) {
      const card=$('gallery').querySelector('[data-sku="'+CSS.escape(item.skuId)+'"]');
      if (card) detailObserver.observe(card);
    }
  }
  function applyFacets(next, categoryId) {
    facets={...facets,...next};
    facetCategoryId=categoryId;
    rememberFacets(facets);
  }

  async function refresh({more=false,notice='',delay=0}={}) {
    if (more && loading) return;
    if (!more) priceOrder='default';
    const request = snapshot();
    request.page=more?state.page+1:1;
    const epoch = ++serial;
    controller?.abort();
    controller=new AbortController();
    const signal=controller.signal;
    loading=more?'more':'retain';
    if (!more && (!matchesDisplayedScope() || !items.length)) loading='skeleton';
    error=null;
    clearTimeout(filterNoticeTimer);
    filterNotice='';
    setNavigationLoading(false);
    if (!more) {
      clearBatchSelection();
      renderChips();
      renderSidebar();
    }
    updateResultState();
    const skeletonUntil=loading==='skeleton'?performance.now()+minimumSkeletonMs:0;
    try {
      if (delay) {
        await waitForRefresh(delay,signal);
        if (signal.aborted || epoch!==serial) return;
      }
      const options={signal,onNavigationStart:()=>setNavigationLoading(true)};
      const result=await catalog.search(request,options);
      if (signal.aborted || epoch!==serial) return;
      if (!more) {
        if (result.facets) applyFacets(result.facets,request.categoryId);
        setNavigationLoading(false);
        renderSidebar();
        renderChips();
      }
      const remaining=skeletonUntil-performance.now();
      if (remaining>0) {
        await waitForRefresh(remaining,signal);
        if (signal.aborted || epoch!==serial) return;
      }
      const merged=more?items.concat(list(result.items)):list(result.items);
      items=[...new Map(merged.map((item)=>[asId(item.skuId),{...item,skuId:asId(item.skuId)}])).values()];
      displayedScope={query:request.query,categoryId:request.categoryId};
      state.page=request.page;
      hasNext=Boolean(result.hasNext) && (!more || list(result.items).length>0);
      source=result.source || '';
      renderCards(loading==='retain' && Boolean(notice));
      hydrateCategories(epoch,signal);
      if (notice && items.length) {
        filterNotice=notice;
        filterNoticeTimer=setTimeout(()=>{
          filterNotice='';
          updateResultProgress();
        },1800);
      }
    } catch {
      if (signal.aborted || epoch!==serial) return;
      if (!isEnglish && !more && request.categoryId && facetCategoryId!==request.categoryId) {
        applyFacets({ fields: catalog.categoryFields(request.categoryId) },request.categoryId);
      }
      error={more,notice};
    } finally {
      if (!signal.aborted && epoch===serial) {
        loading='';
        setNavigationLoading(false);
        if (error && !more) renderSidebar();
        updateResultState();
      }
    }
  }

  function toggleFilter(key,id) {
    const v=asId(id);
    state[key]=state[key].includes(v)?state[key].filter((x)=>x!==v):[...state[key],v];
    refresh({delay:key==='colors'?colorDebounceMs:0});
  }
  function toggleBrand(id) {
    const brandId=asId(id);
    if (!state.brands.includes(brandId)) {
      recent=[brandId,...recent.filter((v)=>v!==brandId)].slice(0,30);
      store('brand-recent',recent);
    }
    toggleFilter('brands',brandId);
  }
  function clearSelectedBrands() {
    if (!state.brands.length) return;
    state.brands=[];
    refresh();
  }
  function toggleFavorite(id) {
    const brandId=asId(id);
    if (favorites.has(brandId)) favorites.delete(brandId);
    else favorites.add(brandId);
    store('brand-favorites',[...favorites]);
    renderSidebar();
  }
  function removeRecent(id) {
    recent=recent.filter((v)=>v!==asId(id));
    store('brand-recent',recent);
    renderSidebar();
  }
  function clearRecent() {
    recent=[];
    store('brand-recent',recent);
    renderSidebar();
  }
  function setCategory(id) {
    const next=asId(id);
    if (state.categoryId===next) return;
    openSpecFields.clear();
    specQueries.clear();
    facetCategoryId='';
    state.specs={};
    state.categoryId=next;
    const seamlessEntry=$('wallpaper-seamless');
    if (seamlessEntry) seamlessEntry.hidden=next!=='53';
  }
  function pickCategory(id) {
    setCategory(id);
    closePanel();
    refresh();
  }
  function pickField(categoryId,fieldId) {
    setCategory(categoryId);
    openSpecFields.add(asId(fieldId));
    closePanel();
    refresh();
  }
  function toggleSpec(field,id) {
    const key=asId(field);
    const value=asId(id);
    const selected=list(state.specs[key]);
    const next=selected.includes(value)?selected.filter((v)=>v!==value):[...selected,value];
    if (next.length) state.specs[key]=next;
    else delete state.specs[key];
    let notice='';
    if (isFinishField(labelFor(key))) {
      if (!next.length) notice=uiText('已清除处理面筛选','Finish filter cleared');
      else if (next.length<=2) notice=uiText('已按「'+next.map(labelFor).join('、')+'」筛选','Filtered by '+next.map(labelFor).join(', '));
      else notice=uiText('已应用处理面筛选','Finish filter applied');
    }
    refresh({notice});
  }
  function clearFilters() {
    setCategory('');
    for (const k of ['brands','colors','newMaterials','serviceAreas']) state[k]=[];
    state.origin='';
    state.priceMin='';
    state.priceMax='';
    price.min=price.max=price.error='';
    refresh();
  }
  function applyPrice() {
    const lo=price.min===''?'':Number(price.min);
    const hi=price.max===''?'':Number(price.max);
    if ((lo!==''&&(!Number.isFinite(lo)||lo<0)) || (hi!==''&&(!Number.isFinite(hi)||hi<0)) || (lo!==''&&hi!==''&&lo>hi)) {
      price.error=uiText('请输入有效的价格区间','Enter a valid price range');
      renderSidebar();
      return;
    }
    price.error='';
    state.priceMin=lo;
    state.priceMax=hi;
    refresh();
  }

  const maybeLogo=$('logo');
  if (seed.logo) { maybeLogo.src=seed.logo; maybeLogo.hidden=false; }
  function submitSearch(query) {
    const changed=state.query!==query;
    if (stickySearchBar && changed) window.scrollTo(0,0);
    state.query=query;
    $('search-input').value=query;
    $('search-clear').hidden=!query;
    refresh();
  }
  $('search-input').value=state.query;
  $('search-clear').hidden=!state.query;
  $('search-input').addEventListener('input',()=>{$('search-clear').hidden=!$('search-input').value;});
  $('search-clear').addEventListener('click',()=>{
    $('search-input').value='';
    $('search-clear').hidden=true;
    if (state.query) submitSearch('');
    $('search-input').focus();
  });
  $('search-form').addEventListener('submit',(e)=>{
    e.preventDefault();
    submitSearch($('search-input').value.trim());
  });
  $('demo-verification').addEventListener('click',(e)=>{
    const button=e.target.closest('[data-demo-verified]');
    if (!button) return;
    const next=button.dataset.demoVerified==='true';
    if (next===demoVerified) return;
    demoVerified=next;
    priceOrder='default';
    for (const option of $('demo-verification').querySelectorAll('[data-demo-verified]')) {
      option.setAttribute('aria-pressed',String(option===button));
    }
    renderDemoPrices();
  });
  $('sort-select').addEventListener('change',(e)=>{
    if (!canSortDemoPrices()) return;
    priceOrder=e.target.value;
    renderDemoPrices();
  });
  $('mobile-filter').addEventListener('click',()=>{mobileOpen=!mobileOpen;if (!mobileOpen) closePanel(false);renderSidebar();});
  $('sidebar').addEventListener('input',(e)=>{
    const specId=e.target.dataset.specSearch;
    if (specId) {
      specQueries.set(specId,e.target.value);
      const field=list(facets.fields).find((item)=>asId(item.id)===specId);
      const options=e.target.closest('.fold-options')?.querySelector('[data-spec-options]');
      if (field && options) {
        options.innerHTML=specOptionsMarkup(field);
        options.scrollTop=0;
      }
    } else if (e.target.id==='min-price') price.min=e.target.value;
    else if (e.target.id==='max-price') price.max=e.target.value;
  });
  $('sidebar').addEventListener('submit',(e)=>{
    if (e.target.id!=='price-form') return;
    e.preventDefault();
    applyPrice();
  });
  $('sidebar').addEventListener('click',(e)=>{
    const button=e.target.closest('button[data-action]');
    if (!button || button.disabled) return;
    const {action:kind,id,field,focusKey}=button.dataset;
    if (kind.startsWith('panel-')) setPanel(kind.slice(6),focusKey);
    else if (kind==='remove-category') pickCategory('');
    else if (kind==='fold' || kind==='spec-fold') {
      const open=kind==='spec-fold'?openSpecFields:enlarged;
      if (open.has(id)) open.delete(id);
      else open.add(id);
      renderSidebar();
    }
    else if (kind==='brand') toggleBrand(id);
    else if (kind==='color') toggleFilter('colors',id);
    else if (kind==='spec') toggleSpec(field,id);
    else if (kind==='origin') {state.origin=id; refresh();}
    else if (kind==='newMaterials'||kind==='serviceAreas') toggleFilter(kind,id);
  });
  $('selection').addEventListener('click',(e)=>{
    const button=e.target.closest('[data-remove]');
    if (!button) return;
    const {remove,id,field}=button.dataset;
    if (remove==='all') clearFilters();
    else if (remove==='spec') toggleSpec(field,id);
    else if (remove==='origin') {state.origin=''; refresh();}
    else if (remove==='price') {state.priceMin=state.priceMax=price.min=price.max=price.error='';refresh();}
    else toggleFilter(remove,id);
  });
  $('result-state').addEventListener('click',(e)=>{
    const command=e.target.closest('[data-command]')?.dataset.command;
    if (command==='retry') refresh(error || {});
    else if (command==='clear') clearFilters();
    else if (command==='edit') $('search-input').focus();
  });
  if (batchButton) {
    $('batch-summary').setAttribute('aria-live','polite');
    $('gallery').addEventListener('change',(e)=>{
      const id=e.target.dataset.selectSku;
      if (!id) return;
      const item=items.find((candidate)=>candidate.skuId===id);
      if (e.target.checked && item) selectedMaterials.set(id,item);
      else selectedMaterials.delete(id);
      renderBatchActions();
    });
    batchButton.addEventListener('click',openBatchDialog);
    $('batch-clear').addEventListener('click',()=>{
      clearBatchSelection();
      $('search-input').focus({preventScroll:true});
    });
    $('batch-cancel').addEventListener('click',()=>$('batch-dialog').close());
    $('batch-form').addEventListener('submit',saveBatchSelection);
  }
  $('load-more').addEventListener('click',()=>{if (hasNext) refresh({more:true});});
  $('sidebar').addEventListener('scroll',queuePanelPosition,{passive:true});
  window.addEventListener('scroll',queuePanelPosition,{passive:true});
  window.addEventListener('resize',queuePanelPosition);
  new ResizeObserver(queuePanelPosition).observe($('filter-popover'));
  const siteSwitch=document.querySelector('.site-switch');
  document.addEventListener('pointerdown',(e)=>{
    if (siteSwitch?.open && !siteSwitch.contains(e.target)) siteSwitch.open=false;
    if (panel && !$('filter-popover').contains(e.target) && !e.target.closest('[aria-controls="filter-popover"]')) closePanel(false);
  });
  document.addEventListener('keydown',(e)=>{
    if (e.key!=='Escape') return;
    if (siteSwitch?.open) {
      siteSwitch.open=false;
      if (siteSwitch.contains(document.activeElement)) siteSwitch.querySelector('summary').focus();
    } else if (panel) closePanel();
  });
  submitSearch(state.query);
})();

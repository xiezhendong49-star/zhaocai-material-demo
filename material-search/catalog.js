(() => {
  'use strict';

  const seed = window.DemoSeed;
  const global = seed.market === 'global';
  const pages = document.querySelector('meta[name="material-demo-hosting"]')?.content === 'github-pages';
  const api = !pages && ['http:', 'https:'].includes(location.protocol) ? (global ? '/api-global' : '/api') : null;
  const pageSize = 80;
  const details = new Map();
  const categoryPaths = new Map();
  const categoryNodes = new Map();
  const hiddenCategoryIds = new Set();
  const navigationCache = new Map();
  const colorScopes = new Map();
  const searchPages = new Map();
  const knownFields = new Map();
  const brands = new Map(seed.brandDirectory.map(item => [item.id, item]));
  const colors = new Map(seed.colors.map(item => [item.id, item]));

  function indexTree(nodes, parents = []) {
    for (const node of nodes) {
      const path = [...parents, { id: node.id, label: node.label }];
      categoryPaths.set(node.id, path);
      categoryNodes.set(node.id, node);
      indexTree(node.children || [], path);
    }
  }
  indexTree(seed.tree);
  const professionalDirectory = !global && window.DemoProfessionalFieldsCN;
  const categorySamples = global ? window.DemoCategorySamplesEN : window.DemoCategorySamplesCN;
  if (professionalDirectory?.tree?.length && Array.isArray(professionalDirectory.fields)) {
    function reuseCategoryIcons(nodes) {
      return nodes.map(node => ({
        ...node,
        icon: categoryNodes.get(node.id)?.icon || node.icon,
        children: reuseCategoryIcons(node.children || []),
      }));
    }
    function designerCategoryTree(nodes, parentHidden = false) {
      return nodes.flatMap(node => {
        const hidden = parentHidden || node.platformShowFlag === 0;
        if (hidden) hiddenCategoryIds.add(id(node.id));
        const children = designerCategoryTree(node.children || [], hidden);
        return hidden ? [] : [{ ...node, children }];
      });
    }
    const fullTree = reuseCategoryIcons(professionalDirectory.tree);
    seed.tree = designerCategoryTree(fullTree);
    seed.fieldDirectory = professionalDirectory.fields.filter(field => !hiddenCategoryIds.has(id(field.categoryId)));
    categoryPaths.clear();
    categoryNodes.clear();
    // Keep full category paths for existing material cards, and use pruned branches for browsing.
    indexTree(fullTree);
    indexTree(seed.tree);
  }

  function designerCategory(option) {
    return !hiddenCategoryIds.has(id(option.id));
  }

  function rememberFields(facets) {
    for (const field of facets.fields || []) knownFields.set(field.id, field);
    return facets;
  }
  for (const scenario of Object.values(seed.scenarios)) {
    if (scenario.facets.categories) scenario.facets.categories = scenario.facets.categories.filter(designerCategory);
    rememberFields(scenario.facets);
  }

  function id(value) {
    return value == null ? '' : String(value);
  }

  function exactCategoryPaths(query) {
    const normalize = (name) => id(name).normalize('NFKC').trim().toLowerCase();
    const name = normalize(query);
    return name ? [...categoryPaths.values()].filter(path =>
      designerCategory(path.at(-1)) && normalize(path.at(-1).label) === name
    ) : [];
  }

  function categoryFields(categoryId) {
    const sample = categorySamples?.[id(categoryId)];
    if (sample) return rememberFields({ fields: fieldOptions(sample.navigation.attrList) }).fields;
    return (seed.fieldDirectory || [])
      .filter(field => id(field.categoryId) === id(categoryId))
      .map(field => ({ id: id(field.id), label: field.label, options: null }));
  }

  function amount(value) {
    if (value == null || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  }

  function option(raw, directory) {
    const key = id(typeof raw === 'string' ? raw : raw.id);
    const label = typeof raw === 'string' ? raw : raw.label || raw.name;
    const known = directory?.get(key);
    return {
      id: key,
      label: label || known?.label || key,
      icon: known?.icon || raw.iconTempUrl || raw.icon || undefined,
    };
  }

  function colorOptions(items) {
    return items.map(value => {
      const result = option(value, colors);
      colors.set(result.id, result);
      return result;
    });
  }

  function fieldOptions(attributes) {
    return (attributes || []).map(value => ({
      id: id(value.id),
      label: value.name,
      options: (value.itemList || []).map(item => option(item)),
    }));
  }

  function navigation(data) {
    return rememberFields({
      categories: (data.cateList || []).map(value => {
        const result = option(value, categoryNodes);
        const node = categoryNodes.get(result.id);
        const hasChildren = node?.children?.length
          ? node.children.some(designerCategory)
          : Boolean(node?.hasChildren);
        return { ...result, hasChildren };
      }).filter(designerCategory),
      brands: (data.brandList || []).map(value => option(value, brands)),
      colors: colorOptions(data.color?.itemList || []),
      fields: fieldOptions(data.attrList),
      newMaterials: (data.newLabelNames || []).map(value => option(value)),
      serviceAreas: seed.serviceAreas,
    });
  }

  function publicItem(raw) {
    const skuId = id(raw.skuId);
    const saved = seed.bySku[skuId];
    const categoryId = id(raw.cateId) || saved?.categoryId || '';
    const categoryPath = categoryPaths.get(categoryId) || saved?.categoryPath || [];
    const materialCode = raw.materialCode || saved?.materialCode || '';
    const minPrice = global ? raw.minPriceUSD : raw.minPrice;
    const maxPrice = global ? raw.maxPriceUSD : raw.maxPrice;
    return {
      skuId,
      spuId: id(raw.spuId),
      name: raw.spuName || '',
      brandId: id(raw.brandId),
      brand: raw.brandName || '',
      series: raw.seriesName || '',
      model: raw.skuNo || '',
      categoryId,
      categoryPath,
      materialCode,
      detailUrl: global && materialCode ? 'https://www.global-ideafusion.com/material/details?no=' + encodeURIComponent(materialCode) : '',
      image: saved?.image || raw.coverImage || raw.coverImageTempUrl || '',
      priceMin: amount(minPrice),
      priceMax: amount(maxPrice),
      priceLocked: minPrice == null && maxPrice == null && raw.hasPriceLimit === true,
    };
  }

  function requestBody(state) {
    const specs = Object.entries(state.specs || {}).filter(([, values]) => values.length);
    return {
      key: state.query?.trim() || null,
      cateId: state.categoryId || null,
      brandList: state.brands || [],
      brandIds: [],
      minPrice: amount(state.priceMin),
      maxPrice: amount(state.priceMax),
      unitValue: null,
      color: null,
      colors: [],
      colorList: (state.colors || []).map(value => colors.get(id(value))?.label).filter(Boolean),
      place: state.origin ? [Number(state.origin)] : [],
      specs: specs.map(([attrId, values]) => {
        const field = knownFields.get(attrId);
        if (!field) throw new Error('当前分类的筛选项已更新，请重新选择。');
        const labels = new Map(field.options.map(o => [o.id, o.label]));
        return {
          attrId,
          label: field.label,
          attrValue: values.map(id => ({ id, label: labels.get(id) || '' })),
        };
      }),
    };
  }

  function listRequestBody(state, body) {
    const newLabelName = (state.newMaterials || []).map(value =>
        seed.newMaterials.find(item => item.id === value)?.label || value,
      ).join(',');
    const serviceAreas = (state.serviceAreas || []).map(value =>
        seed.serviceAreas.find(item => item.id === value)?.path || value,
      ).join(',');
    if (!global) return { ...body, newLabelName, serviceAreas };
    return { ...body, ...(newLabelName && { newLabelName }), ...(serviceAreas && { serviceAreas }) };
  }

  async function request(method, body, signal) {
    if (!api) throw new Error('实时搜索需要启动本地预览');
    const timeout = AbortSignal.timeout(global ? 6500 : 12000);
    const activeSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const options = { credentials: 'omit', signal: activeSignal };
    if (body) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    const response = await fetch(api + '/' + method, options);
    if (!response.ok) throw new Error('线上接口返回 ' + response.status);
    const parsed = await response.json();
    if (parsed.code !== 200 || parsed.success === false || parsed.data == null) {
      throw new Error(parsed.message || '线上接口暂不可用');
    }
    return parsed.data;
  }

  function hasCommonFilters(state) {
    return Boolean(
      state.brands?.length || state.colors?.length || state.origin ||
      state.newMaterials?.length || state.serviceAreas?.length ||
      amount(state.priceMin) !== null || amount(state.priceMax) !== null,
    );
  }

  function hasCategoryScope(state) {
    return Boolean(state.query?.trim() || hasCommonFilters(state));
  }

  function archiveKey(state) {
    if (hasCommonFilters(state) || (state.sort && state.sort !== 'default')) return '';
    const query = state.query?.trim().toUpperCase();
    const specs = Object.entries(state.specs || {}).filter(([, values]) => values.length);
    if (!state.categoryId && !specs.length) {
      if (query === '水墨') return 'mixed';
      if (query === 'MY27-1') return 'model';
    }
    if (query !== '水墨' || state.categoryId !== '3') return '';
    if (!specs.length) return 'stone';
    if (specs.length === 1 && specs[0][0] === '6' &&
        specs[0][1].length === 1 && specs[0][1][0] === '1659084870482722818') {
      return 'polished';
    }
    return '';
  }

  function exactAvailability(nav, rows, key, page) {
    if (key !== 'polished' || page !== 1 || !rows.length || rows.length >= pageSize) return nav;
    const recorded = seed.scenarios.polished?.facets.brands || [];
    const provenAbsent = new Set(recorded.filter(brand => brand.available === false).map(brand => brand.id));
    if (!rows.every(item => item.brandId)) return nav;
    const present = new Set(rows.map(item => id(item.brandId)));
    return {
      ...nav,
      brands: nav.brands.map(brand => provenAbsent.has(brand.id)
        ? { ...brand, available: present.has(brand.id) }
        : brand),
    };
  }

  function isDefaultScope(state) {
    return !state.query?.trim() && !state.categoryId && !hasCommonFilters(state) &&
      !Object.values(state.specs || {}).some(values => values.length);
  }

  function defaultResult(sort) {
    let items = seed.defaultItems;
    if (global && pages) {
      const extra = (seed.archiveRows || []).slice(0, 24).map(publicItem);
      items = [...new Map([...items, ...extra].filter(item => item.skuId).map(item => [item.skuId, item])).values()];
    }
    if (sort === 'priceAsc' || sort === 'priceDesc') {
      const direction = sort === 'priceAsc' ? 1 : -1;
      const prices = item => direction === 1
        ? item.priceMin ?? item.priceMax
        : item.priceMax ?? item.priceMin;
      items = [...items].sort((a, b) => {
        const left = prices(a), right = prices(b);
        if (left == null) return right == null ? 0 : 1;
        if (right == null) return -1;
        return direction * (left - right);
      });
    }
    return {
      items,
      facets: {
        categories: seed.tree,
        brands: seed.brandDirectory,
        colors: seed.colors,
        fields: [],
        newMaterials: seed.newMaterials,
        serviceAreas: seed.serviceAreas,
      },
      hasNext: false,
      source: 'sample',
    };
  }

  async function searchNavigation(body, signal) {
    const colorScope = body.colorList.length ? { ...body, colorList: [] } : null;
    const colorScopeKey = JSON.stringify(colorScope || body);
    const cachedColors = colorScope && colorScopes.get(colorScopeKey);
    const [data, brandScope, candidateColors] = await Promise.all([
      request('getLeftNavigation', body, signal),
      body.brandList.length
        ? request('getLeftNavigation', { ...body, brandList: [] }, signal).catch(() => null)
        : null,
      colorScope && !cachedColors
        ? request('getLeftNavigation', colorScope, signal)
          .then(scope => colorOptions(scope.color?.itemList || []))
          .catch(() => null)
        : cachedColors,
    ]);
    signal?.throwIfAborted();
    const available = navigation(data);
    if (Array.isArray(brandScope?.brandList)) {
      available.brands = brandScope.brandList.map(value => option(value, brands));
    }
    if (candidateColors) available.colors = candidateColors;
    if (!colorScope || candidateColors) colorScopes.set(colorScopeKey, available.colors);
    navigationCache.set(JSON.stringify(body), available.categories);
    return available;
  }

  function globalArchive(state) {
    const keyword = state.query?.trim().toLowerCase();
    if (!keyword && !state.brands?.length) return null;
    if (state.categoryId || state.colors?.length || state.origin || state.newMaterials?.length || state.serviceAreas?.length ||
        amount(state.priceMin) !== null || amount(state.priceMax) !== null || Object.values(state.specs || {}).some(values => values.length)) return null;
    const brandNames = new Set((state.brands || []).map(value => brands.get(value)?.label));
    const rows = (seed.archiveRows || []).filter(row =>
      (!brandNames.size || brandNames.has(row.brandName)) &&
      (!keyword || [row.spuName, row.skuNo, row.seriesName, row.brandName].some(value => value?.toLowerCase().includes(keyword))),
    );
    if (!rows.length) return null;
    return { ...defaultResult('default'), items: rows.map(publicItem), source: 'archive' };
  }

  async function search(state, { signal, onNavigationStart } = {}) {
    signal?.throwIfAborted();
    const page = state.page || 1;
    const initial = page === 1 && isDefaultScope(state);
    if (initial && (!global || !api || state.sort !== 'default')) return defaultResult(state.sort);
    const sample = !api && page === 1 && categorySamples?.[state.categoryId];
    const entries = Object.entries(state.specs || {}).filter(([, values]) => values.length);
    const variantKey = entries.length === 1 ? entries[0][0] + ':' + [...entries[0][1]].sort().join(',') : null;
    const archivedCategory = !entries.length ? sample : sample?.variants?.[variantKey];
    if (archivedCategory && !state.query?.trim() && !hasCommonFilters(state)) {
      return {
        items: archivedCategory.rows.map(publicItem),
        facets: navigation(archivedCategory.navigation),
        hasNext: false,
        source: 'archive',
      };
    }

    const key = archiveKey(state);
    try {
      const body = requestBody(state);
      if (state.sort && state.sort !== 'default') {
        throw new Error('线上价格排序需认证。可在默认展示样本中体验价格排序。');
      }
      const listBody = listRequestBody(state, body);
      const listKey = JSON.stringify(listBody);
      const previousIds = page === 1 ? [] : searchPages.get(listKey)?.get(page - 1) || [];
      if (page === 1 && api) onNavigationStart?.();
      const paging = { pageNo: page, currentPage: page, pageSize, notInIds: previousIds };
      const [rows, available] = await Promise.all([
        request('getPlatFormGoodsList', { ...listBody, ...paging }, signal),
        page === 1 ? searchNavigation(body, signal) : null,
      ]);
      signal?.throwIfAborted();
      if (!Array.isArray(rows)) throw new Error('线上返回了无法读取的物料列表');
      const nav = available ? exactAvailability(available, rows, key, page) : null;
      const seen = new Set(previousIds);
      const items = rows.map(publicItem).filter(item => {
        if (!item.skuId || seen.has(item.skuId)) return false;
        seen.add(item.skuId);
        return true;
      });
      const pages = page === 1 ? new Map() : searchPages.get(listKey) || new Map();
      pages.set(page, [...seen]);
      searchPages.set(listKey, pages);
      return { items, facets: nav, hasNext: rows.length >= pageSize && items.length > 0, source: 'live' };
    } catch (error) {
      signal?.throwIfAborted();
      if (global && page === 1) {
        if (initial) return { ...defaultResult(state.sort), source: 'archive' };
        const sample = globalArchive(state);
        if (sample) return sample;
      }
      const archived = page === 1 && key && seed.scenarios[key];
      if (!archived) throw error;
      rememberFields(archived.facets);
      return { ...archived, hasNext: false, source: 'archive' };
    }
  }

  async function categories(state, categoryId, { signal } = {}) {
    signal?.throwIfAborted();
    if (hiddenCategoryIds.has(id(categoryId))) return [];
    const scope = { ...state, categoryId, specs: {} };
    const children = (categoryNodes.get(categoryId)?.children || []).filter(designerCategory);
    const browseDefault = isDefaultScope({ ...scope, categoryId: null });
    if (browseDefault && (!global || !categoryId || children.length)) return categoryId ? children : seed.tree;
    const body = requestBody(scope);
    const key = JSON.stringify(body);
    if (navigationCache.has(key)) return navigationCache.get(key);
    try {
      const data = await request('getLeftNavigation', body, signal);
      const options = navigation(data).categories;
      navigationCache.set(key, options);
      return options;
    } catch (error) {
      signal?.throwIfAborted();
      if (scope.query?.trim() === '水墨' && !hasCommonFilters(scope) && seed.inkCategoryChildren?.[categoryId]) {
        return seed.inkCategoryChildren[categoryId].filter(designerCategory);
      }
      const archived = seed.scenarios[archiveKey(scope)];
      if (!archived) throw error;
      return archived.facets.categories;
    }
  }

  function derivePath(data) {
    const category = id(data.cateId);
    const stored = categoryPaths.get(category);
    if (stored) return stored;
    const labels = String(data.cateFullPath || data.cateName || '').split('/').map(label => label.trim()).filter(Boolean);
    return labels.map((label, i) => ({ id: i === labels.length - 1 ? category : '', label }));
  }

  async function getDetails(item, { signal } = {}) {
    signal?.throwIfAborted();
    if (!item.spuId || item.categoryPath?.length) return item;
    if (!details.has(item.spuId)) {
      const value = request('viewSpuDetail?spuId=' + encodeURIComponent(item.spuId))
        .then(data => ({ categoryId: id(data.cateId), categoryPath: derivePath(data) }))
        .catch(error => { details.delete(item.spuId); throw error; });
      details.set(item.spuId, value);
    }
    const category = await details.get(item.spuId);
    signal?.throwIfAborted();
    return category.categoryPath.length ? { ...item, ...category } : item;
  }

  window.MaterialCatalog = { search, categories, getDetails, hasCategoryScope, exactCategoryPaths, categoryFields, sampleOnly: !api };
})();

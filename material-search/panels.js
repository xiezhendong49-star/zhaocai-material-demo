(function () {
  'use strict';

  const isEnglish = document.documentElement.lang.toLowerCase().startsWith('en');
  const uiText = (chinese, english) => isEnglish ? english : chinese;
  const names = {
    category: uiText('分类', 'Category'),
    fields: uiText('找筛选项', 'Find a filter'),
    brands: uiText('品牌', 'Brands'),
    colors: uiText('色系', 'Colors'),
  };
  const stateByPanel = new Map();
  const array = (value) => Array.isArray(value) ? value : [];
  const idOf = (option) => String(option.id);
  const nameOf = (option) => option.label || option.name || '';
  const normal = (value) => String(value || '').trim().normalize('NFKC').toLowerCase();

  function matchBrands(brands, keyword) {
    const query = normal(keyword);
    if (!query) return brands;
    const exact = [], prefix = [], contains = [];
    for (const brand of brands) {
      const name = normal(nameOf(brand));
      if (name === query) exact.push(brand);
      else if (name.startsWith(query)) prefix.push(brand);
      else if (name.includes(query)) contains.push(brand);
    }
    return exact.concat(prefix, contains);
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function button(className, label, action) {
    const control = node('button', className, label);
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }

  function icon(source, className) {
    if (!source || /^(?:javascript|vbscript):/i.test(source)) return null;
    const img = node('img', className);
    img.alt = '';
    img.src = source;
    img.addEventListener('error', () => img.remove(), { once: true });
    return img;
  }

  function optionDirectory(roots) {
    const result = new Map();
    function visit(items, ancestors) {
      for (const item of array(items)) {
        const path = [...ancestors, idOf(item)];
        result.set(idOf(item), { ...item, path });
        visit(item.children, path);
      }
    }
    visit(roots, []);
    return result;
  }

  function searchBox(initial, placeholder, onChange, clearLabel) {
    const form = node('form', 'fp-search');
    const shell = node('div', 'fp-search-shell');
    const glyph = node('span', 'fp-search-icon');
    glyph.setAttribute('aria-hidden', 'true');
    const input = node('input', 'fp-search-input');
    input.type = 'search';
    input.dataset.panelFocus = 'search';
    input.value = initial;
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
    input.autocomplete = 'off';
    const clear = button('fp-search-clear', '×', () => {
      input.value = '';
      clear.hidden = true;
      onChange('');
      input.focus();
    });
    clear.setAttribute('aria-label', clearLabel);
    clear.dataset.panelFocus = 'clear-search';
    clear.hidden = !input.value;
    input.addEventListener('input', () => {
      clear.hidden = !input.value;
      onChange(input.value);
    });
    shell.append(glyph, input, clear);
    form.append(shell);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
    });
    return form;
  }

  function placeholder(text) {
    const message = node('p', 'fp-empty', text);
    message.setAttribute('role', 'status');
    return message;
  }

  function categoryPanel(root, ctx, ui, onFieldPreview, hasFields) {
    if (ui.query == null) ui.query = '';
    const tree = array(ctx.seed.tree);
    const directory = optionDirectory(tree);
    const selected = ctx.state.categoryId == null ? '' : String(ctx.state.categoryId);
    const path = ui.path || (directory.get(selected)?.path || []).slice(0, 2);
    ui.path = path;
    const searchResults = node('div', 'fp-category-search-results');
    const suggestions = node('section', 'fp-category-suggestions');
    const matchingCategoryLabel = uiText('匹配的分类', 'Matching categories');
    suggestions.hidden = true;
    suggestions.setAttribute('aria-label', matchingCategoryLabel);
    const area = node('div', 'fp-columns');
    const categorySearch = searchBox(ui.query, uiText('搜索分类，如大理石', 'Search categories, e.g. Marble'), (query) => {
      ui.query = query;
      paintSearch();
    }, uiText('清除分类搜索', 'Clear category search'));
    root.append(categorySearch, suggestions, searchResults, area);
    const lists = [[], [], []];
    const busy = [false, false, false];
    const errored = [false, false, false];
    const revisions = [0, 0, 0];
    const scoped = Boolean(ctx.categorySearchScoped && ctx.getChildren);
    const categoryRequests = new Map();
    let searchRevision = 0;
    const cols = Array.from({ length: 3 }, () => {
      const col = node('section', 'fp-category-column');
      const heading = node('h3', 'fp-column-heading');
      const contents = node('div', 'fp-category-list');
      col.append(heading, contents);
      area.append(col);
      return { col, heading, contents, rows: new Map() };
    });

    function enrich(items) {
      return array(items).map((item) => ({ ...directory.get(idOf(item)), ...item }));
    }

    function categoryMatches(query) {
      const needle = normal(query);
      if (!needle) return [];
      const exact = [], prefix = [], contains = [];
      for (const [id, item] of directory) {
        const name = normal(nameOf(item));
        if (!name.includes(needle)) continue;
        if (name === needle) exact.push([id, item]);
        else if (name.startsWith(needle)) prefix.push([id, item]);
        else contains.push([id, item]);
      }
      return exact.concat(prefix, contains);
    }

    function categoryPath(item) {
      return array(item.path).map((id) => nameOf(directory.get(id) || {})).filter(Boolean);
    }

    function loadChildren(parent) {
      const request = () => Promise.resolve().then(() => ctx.getChildren(parent));
      if (!scoped) return request();
      if (!categoryRequests.has(parent)) {
        categoryRequests.set(parent, request().catch((error) => {
          categoryRequests.delete(parent);
          throw error;
        }));
      }
      return categoryRequests.get(parent);
    }

    async function scopedMatches(matches, isCurrent) {
      let available = matches;
      let incomplete = false;
      for (const level of [0, 1, 2]) {
        const parents = [...new Set(available.filter(([, item]) => item.path.length > level)
          .map(([, item]) => item.path[level - 1] ?? null))];
        const allowed = new Map();
        // Verify only branches needed by these matches, using the same data as the tree.
        for (let index = 0; index < parents.length; index += 4) {
          if (!isCurrent()) return null;
          await Promise.all(parents.slice(index, index + 4).map(async (parent) => {
            try {
              const children = await loadChildren(parent);
              allowed.set(parent, new Set(array(children).map(idOf)));
            } catch {
              incomplete = true;
            }
          }));
        }
        available = available.filter(([, item]) => item.path.length <= level ||
          allowed.get(item.path[level - 1] ?? null)?.has(item.path[level]));
      }
      return { matches: available, incomplete };
    }

    function bindCategoryPreview(target, id, browse, focusTarget = target) {
      if (!onFieldPreview && !browse) return;
      let dwell;
      target.addEventListener('pointerenter', (event) => {
        if (event.pointerType !== 'mouse') return;
        dwell = setTimeout(() => {
          if (!target.isConnected) return;
          onFieldPreview?.(id);
          browse?.();
        }, 120);
      });
      target.addEventListener('pointerleave', () => clearTimeout(dwell));
      if (onFieldPreview) focusTarget.addEventListener('focus', () => {
        if (focusTarget.matches(':focus-visible')) onFieldPreview(id);
      });
    }

    function touchFieldPreview(id, label) {
      if (!hasFields?.(id) || !matchMedia('(hover: none)').matches) return null;
      const control = button('fp-category-preview fp-field-trigger', '☷', () => onFieldPreview(id, true));
      control.setAttribute('aria-label', uiText(`查看${label}的筛选`, `Show filters for ${label}`));
      return control;
    }

    function categorySearchRow([id, item]) {
      const row = button('fp-category-search-row', '', () => ctx.pickCategory(id));
      row.dataset.categoryOption = id;
      row.dataset.panelFocus = `category-search-${id}`;
      row.append(node('span', 'fp-category-search-name', nameOf(item)),
        node('span', 'fp-category-search-path', categoryPath(item).join(' / ')));
      bindCategoryPreview(row, id);
      const control = touchFieldPreview(id, nameOf(item));
      if (!control) return row;
      const entry = node('div', 'fp-category-entry');
      entry.append(row, control);
      return entry;
    }

    function showSearchResults(matches, active, incomplete = false) {
      searchResults.replaceChildren(...matches.map(categorySearchRow));
      searchResults.removeAttribute('aria-busy');
      if (!matches.length && !incomplete) {
        searchResults.append(placeholder(scoped
          ? uiText('当前物料结果中没有匹配的分类', 'No matching categories in these results')
          : uiText('没有匹配的分类', 'No matching categories')));
      }
      if (incomplete) {
        const retry = button('fp-retry', uiText('重新加载分类', 'Reload categories'), paintSearch);
        searchResults.append(placeholder(uiText('部分分类暂时无法加载', 'Some categories could not be loaded')), retry);
      }
      if (active) searchResults.querySelector(`[data-panel-focus="${CSS.escape(active)}"]`)?.focus({ preventScroll: true });
    }

    function paintSearch() {
      const revision = ++searchRevision;
      const query = normal(ui.query);
      onFieldPreview?.(null);
      const active = searchResults.contains(document.activeElement) ? document.activeElement.dataset.panelFocus : null;
      searchResults.replaceChildren();
      searchResults.removeAttribute('aria-busy');
      searchResults.hidden = !query;
      area.hidden = Boolean(query);
      suggestions.hidden = true;
      suggestions.replaceChildren();
      const isCurrent = () => revision === searchRevision && root.isConnected;
      if (!query) {
        const candidates = array(ctx.matchingCategories).map(path => idOf(path.at(-1)))
          .filter(id => directory.has(id)).map(id => [id, directory.get(id)]);
        if (scoped && candidates.length) Promise.resolve().then(() => scopedMatches(candidates, isCurrent)).then(result => {
          if (!isCurrent() || !result?.matches.length) return;
          suggestions.replaceChildren(node('h3', 'fp-column-heading', matchingCategoryLabel),
            ...result.matches.slice(0, 3).map(categorySearchRow));
          suggestions.hidden = false;
        });
        return;
      }
      const matches = categoryMatches(query);
      if (!scoped || !matches.length) {
        showSearchResults(matches, active);
        return;
      }
      searchResults.setAttribute('aria-busy', 'true');
      searchResults.append(placeholder(uiText('正在查找当前结果中的分类…', 'Searching categories in these results…')));
      Promise.resolve().then(() => scopedMatches(matches, isCurrent)).then((result) => {
        if (result && isCurrent()) showSearchResults(result.matches, active, result.incomplete);
      });
    }

    function highlight(level) {
      for (const [id, { entry, expand }] of cols[level].rows) {
        const isOpen = path[level] === id;
        entry.classList.toggle('is-open', isOpen);
        expand?.setAttribute('aria-expanded', String(isOpen));
      }
    }

    function preview(level, id) {
      if (path[level] === id) return;
      path.splice(level, path.length - level, id);
      highlight(level);
      for (let next = level + 1; next < 3; next++) {
        lists[next] = [];
        busy[next] = false;
        errored[next] = false;
        revisions[next]++;
        cols[next].contents.scrollTop = 0;
        }
      if (level === 0) paint(2);
      load(level + 1, id);
    }

    function categoryRow(level, item) {
      const id = idOf(item);
      const label = nameOf(item);
      const entry = node('div', 'fp-category-entry');
      const row = button('fp-category-row', '', () => ctx.pickCategory(id));
      row.dataset.categoryOption = id;
      row.setAttribute('aria-pressed', String(selected === id));
      row.append(node('span', 'fp-row-name', label));
      const picture = icon(item.icon, 'fp-category-icon');
      if (picture) row.prepend(picture);
      entry.append(row);
      const fieldControl = touchFieldPreview(id, label);
      if (fieldControl) entry.append(fieldControl);

      let expand;
      if (level < 2 && (array(item.children).length || item.hasChildren)) {
        expand = button('fp-category-preview', '›', () => {
          preview(level, id);
        });
        expand.dataset.categoryOption = `expand-${id}`;
        expand.setAttribute('aria-label', uiText(`展开${label}下级分类`, `Show subcategories of ${label}`));
        entry.append(expand);
        row.addEventListener('keydown', (event) => {
          if (event.key !== 'ArrowRight') return;
          event.preventDefault();
          onFieldPreview?.(id);
          preview(level, id);
          cols[level + 1].contents.querySelector('button')?.focus();
        });
      }
      bindCategoryPreview(entry, id, expand ? () => preview(level, id) : undefined, row);
      cols[level].rows.set(id, { entry, expand });
      return entry;
    }

    function paint(level) {
      const { col, heading, contents, rows } = cols[level];
      const allId = level ? path[level - 1] : null;
      const headingText = level ? nameOf(directory.get(allId) || {}) : uiText('一级分类', 'Main categories');
      const active = contents.contains(document.activeElement) ? document.activeElement.dataset.categoryOption : null;
      const scrollTop = contents.scrollTop;
      heading.textContent = headingText;
      col.setAttribute('aria-label', headingText || uiText(`第${level + 1}级分类`, `Level ${level + 1} categories`));
      contents.replaceChildren();
      rows.clear();
      contents.setAttribute('aria-busy', String(busy[level]));
      if (level && !allId) return;

      const allLabel = level ? uiText(`全部${headingText}`, `All ${headingText}`) : uiText('全部分类', 'All categories');
      const all = button('fp-category-row fp-category-all', allLabel, () => ctx.pickCategory(allId));
      all.dataset.categoryOption = `all-${level}`;
      all.setAttribute('aria-pressed', String(selected === String(allId ?? '')));
      bindCategoryPreview(all, allId);
      contents.append(all);
      if (busy[level] && !lists[level].length) {
        contents.append(placeholder(uiText('正在更新分类…', 'Loading categories…')));
      } else if (errored[level] && !lists[level].length) {
        const retry = button('fp-retry', uiText('重新加载分类', 'Reload categories'), () => load(level, allId));
        retry.dataset.categoryOption = `retry-${level}`;
        contents.append(retry);
      } else if (!lists[level].length) {
        contents.append(placeholder(uiText('当前范围没有下级分类', 'No subcategories here')));
      }
      for (const item of lists[level]) contents.append(categoryRow(level, item));
      highlight(level);
      contents.scrollTop = scrollTop;
      if (active) {
        const restore = Array.from(contents.querySelectorAll('button')).find((row) => row.dataset.categoryOption === active);
        (restore || all).focus({ preventScroll: true });
      }
    }

    function load(level, parent, initial) {
      const version = ++revisions[level];
      if (initial) lists[level] = enrich(initial);
      if (!ctx.getChildren) {
        lists[level] = enrich(parent ? directory.get(parent)?.children : tree);
        paint(level);
        return;
      }
      busy[level] = true;
      errored[level] = false;
      paint(level);
      loadChildren(parent).then((items) => {
        if (version !== revisions[level]) return;
        lists[level] = enrich(items);
      }).catch(() => {
        if (version === revisions[level]) errored[level] = true;
      }).finally(() => {
        if (version !== revisions[level]) return;
        busy[level] = false;
        paint(level);
      });
    }

    const roots = array(ctx.facets.categories).filter((item) => directory.get(idOf(item))?.path.length === 1);
    load(0, null, roots.length ? roots : (!ctx.state.query && !selected ? tree : []));
    for (let level = 1; level <= path.length; level++) {
      load(level, path[level - 1]);
    }
    paintSearch();
  }

  const professionalFieldIndexes = new WeakMap();

  function indexProfessionalFields(seed) {
    if (professionalFieldIndexes.has(seed)) return professionalFieldIndexes.get(seed);
    const directory = optionDirectory(seed.tree);
    const options = array(seed.fieldDirectory).map((field) => {
      const categoryId = String(field.categoryId);
      const path = directory.get(categoryId)?.path || [categoryId];
      const labels = path.map(id => directory.get(id)?.label).filter(Boolean);
      const categoryLabel = !isEnglish && labels.length ? labels.join(' › ') : field.categoryLabel || labels.at(-1) || '';
      return {
        ...field, categoryId, categoryLabel, depth: path.length, rootId: path[0],
        icon: directory.get(categoryId)?.icon,
        searchText: normal(`${categoryLabel} ${field.label}`),
      };
    });
    if (!isEnglish) options.sort((a, b) => a.depth - b.depth);
    const byCategory = new Map();
    const byRoot = new Map();
    for (const field of options) {
      if (!byCategory.has(field.categoryId)) byCategory.set(field.categoryId, []);
      if (!byRoot.has(field.rootId)) byRoot.set(field.rootId, []);
      byCategory.get(field.categoryId).push(field);
      byRoot.get(field.rootId).push(field);
    }
    const index = { directory, options, byCategory, byRoot };
    professionalFieldIndexes.set(seed, index);
    return index;
  }

  function fieldsPanel(root, ctx, ui) {
    const { directory, options, byCategory, byRoot } = indexProfessionalFields(ctx.seed);
    const selectedId = String(ctx.state.categoryId || '');
    const touchBrowse = !isEnglish && matchMedia('(hover: none)').matches;
    const rootId = (item) => directory.get(idOf(item))?.path[0] || idOf(item);
    const initial = array(ctx.facets.categories);
    const selectedRoot = directory.get(selectedId)?.path[0];
    if (!isEnglish) root.classList.add('fp-field-full-path');
    let allowed = new Set(initial.map(rootId));
    if (selectedRoot) allowed.add(selectedRoot);
    if (!allowed.size && !ctx.state.query && !ctx.state.categoryId) {
      allowed = new Set(array(ctx.seed.tree).map(idOf));
    }
    const scopes = node('div', 'fp-field-head');
    const categoryHeading = node('span', '', names.category);
    scopes.append(categoryHeading, node('span', '', uiText('筛选项', 'Filter')));
    const results = node('div', 'fp-field-results');
    const browse = button('fp-field-back', '‹ 按分类浏览', () => {
      ui.fieldGroup = '';
      ui.browseGroups = true;
      paint();
      loadRootScope();
      results.querySelector('.fp-field-group')?.focus({ preventScroll: true });
    });
    browse.dataset.panelFocus = 'field-browse';
    const more = button('fp-field-more', '显示更多筛选项', appendFields);
    let matches = [];
    let shown = 0;
    let requestedRootScope = false;

    function loadRootScope() {
      if (!selectedId || !ctx.getChildren || requestedRootScope) return;
      requestedRootScope = true;
      Promise.resolve().then(() => ctx.getChildren(null)).then((roots) => {
        const size = allowed.size;
        for (const item of array(roots)) allowed.add(rootId(item));
        if (allowed.size !== size && root.isConnected) paint();
      }).catch(() => { requestedRootScope = false; });
    }

    function appendFields() {
      const focusNew = document.activeElement === more;
      const batch = document.createDocumentFragment();
      const nextFields = matches.slice(shown, shown + (isEnglish ? matches.length : 32));
      for (const field of nextFields) {
        const row = button('fp-field-row', '', () => ctx.pickField(field.categoryId, String(field.id)));
        row.setAttribute('aria-label', `${field.categoryLabel} · ${field.label}`);
        const category = node('span', 'fp-field-category');
        const picture = icon(field.icon, 'fp-category-icon');
        if (picture) category.append(picture);
        category.append(node('span', 'fp-field-path', field.categoryLabel));
        row.append(category, node('span', 'fp-field-name', field.label), node('span', 'fp-chevron', '›'));
        batch.append(row);
      }
      const first = batch.firstElementChild;
      shown += nextFields.length;
      results.insertBefore(batch, more);
      more.hidden = shown >= matches.length;
      if (focusNew) first?.focus({ preventScroll: true });
    }

    results.addEventListener('scroll', () => {
      if (!more.hidden && results.scrollHeight - results.scrollTop - results.clientHeight < 100) appendFields();
    }, { passive: true });

    function paintGroups() {
      const groups = array(ctx.seed.tree).filter(category => allowed.has(idOf(category)) && byRoot.has(idOf(category)));
      for (const category of groups) {
        const row = button('fp-field-group', '', () => {
          ui.fieldGroup = idOf(category);
          paint();
          browse.focus({ preventScroll: true });
        });
        const picture = icon(category.icon, 'fp-category-icon');
        if (picture) row.append(picture);
        row.append(node('span', 'fp-field-group-label', nameOf(category)), node('span', 'fp-chevron', '›'));
        results.append(row);
      }
      if (!groups.length) results.append(placeholder('当前范围没有分类专属筛选项'));
    }

    function paint() {
      const needle = normal(ui.query);
      const terms = isEnglish ? [needle] : needle.split(/[\s›>/]+/).filter(Boolean);
      const activeId = ui.previewCategoryId ?? selectedId;
      const grouping = touchBrowse && !terms.length && !ui.fieldGroup && (!activeId || ui.browseGroups);
      browse.hidden = !touchBrowse || Boolean(terms.length) || grouping;
      scopes.hidden = grouping || (!isEnglish && !terms.length && !activeId && !ui.fieldGroup);
      categoryHeading.textContent = !terms.length && !ui.fieldGroup && directory.has(activeId)
        ? nameOf(directory.get(activeId)) : names.category;
      shown = 0;
      more.hidden = true;
      results.replaceChildren();
      results.scrollTop = 0;
      if (grouping) { paintGroups(); return; }

      if (!isEnglish && !terms.length && !ui.fieldGroup) {
        matches = array(byCategory.get(activeId));
      } else {
        const candidates = isEnglish || terms.length ? options : byRoot.get(ui.fieldGroup);
        matches = array(candidates).filter(field => allowed.has(field.rootId) && terms.every(term => field.searchText.includes(term)));
      }
      if (terms.length && selectedId && !isEnglish) {
        const exact = field => Number(field.categoryId === selectedId);
        const nearby = field => Number(field.rootId === selectedRoot);
        matches.sort((a, b) => exact(b) - exact(a) || nearby(b) - nearby(a));
      }
      if (!matches.length) {
        let message = uiText('当前范围没有分类专属筛选项', 'No category-specific filters here');
        if (needle) message = uiText('当前范围没有匹配的筛选项', 'No matching filters');
        else if (!isEnglish && !activeId) message = '将鼠标停在左侧分类上，查看该分类的专业筛选项。';
        else if (!isEnglish && directory.has(activeId)) message = `「${nameOf(directory.get(activeId))}」暂无专业筛选项`;
        results.append(placeholder(message));
        return;
      }
      results.append(more);
      appendFields();
    }
    const searchLabel = uiText('搜索筛选项，如处理面', 'Search filters, e.g. Finish');
    const clearLabel = uiText('清除筛选项搜索', 'Clear filter search');
    const search = searchBox(ui.query, searchLabel, (query) => {
      ui.query = query;
      paint();
      if (normal(query)) loadRootScope();
    }, clearLabel);
    search.querySelector('input').dataset.panelFocus = 'field-search';
    root.append(search, browse, scopes, results);
    if (ctx.state.query) root.append(node('p', 'fp-panel-foot', uiText(`选中筛选项后切换到对应分类，保留「${ctx.state.query}」`,
      `Choosing a filter switches to its category and keeps your search for “${ctx.state.query}”.`)));
    paint();
    if (isEnglish || normal(ui.query) || ui.browseGroups) loadRootScope();
    return (id) => {
      const next = String(id ?? '');
      if (ui.previewCategoryId === next) return;
      ui.previewCategoryId = next;
      ui.fieldGroup = '';
      ui.browseGroups = false;
      if (!normal(ui.query)) paint();
    };
  }

  function categoryAndFieldsPanel(root, head, ctx, ui) {
    root.classList.add('fp-category-pair');
    const { directory, byCategory } = indexProfessionalFields(ctx.seed);
    const category = node('section', 'fp-pair-pane');
    category.append(head);
    const fields = node('section', 'fp-pair-pane fp-field-preview');
    const fieldHead = node('header', 'fp-head');
    const title = node('h2');
    const results = node('div', 'fp-field-results');
    fieldHead.append(title);
    fields.append(fieldHead, results);
    fields.hidden = true;
    root.append(category, fields);

    let previewedId;
    function showFields(id, reveal = false) {
      const key = String(id ?? '');
      if (previewedId !== key) {
        previewedId = key;
        const matches = array(byCategory.get(key));
        fields.hidden = !matches.length;
        const label = nameOf(directory.get(key) || {}).trim();
        title.textContent = matches.length ? uiText(`${label}的筛选`, `${label} filters`) : '';
        fields.setAttribute('aria-label', title.textContent);
        const rows = matches.map((field) => {
          const row = button('fp-field-row', '', () => ctx.pickField(field.categoryId, String(field.id)));
          row.setAttribute('aria-label', `${field.categoryLabel} · ${field.label}`);
          row.append(node('span', 'fp-field-name', field.label), node('span', 'fp-chevron', '›'));
          return row;
        });
        results.replaceChildren(...rows);
        results.scrollTop = 0;
      }
      if (reveal && !fields.hidden) fields.scrollIntoView({ block: 'nearest' });
    }

    categoryPanel(category, ctx, ui, showFields, id => Boolean(byCategory.get(String(id))?.length));
  }

  function brandInitial(value) {
    const letter = String(value).trim().charAt(0).toUpperCase();
    return /^[A-Z]$/.test(letter) ? letter : '#';
  }

  const brandCollator = new Intl.Collator(['en', 'zh-Hans-CN'], { sensitivity: 'base' });
  const brandDirectories = new WeakMap();

  function brandPanel(root, ctx, ui) {
    if (ui.query == null) ui.query = ctx.brandQuery || '';
    const exact = new Map(array(ctx.facets.brands).map((item) => [idOf(item), item]));
    if (!brandDirectories.has(ctx.seed)) {
      brandDirectories.set(ctx.seed, new Map(array(ctx.seed.brandDirectory).map((item) => [idOf(item), item])));
    }
    const directory = brandDirectories.get(ctx.seed);
    const selected = new Set(array(ctx.state.brands).map(String));
    const favorites = new Set(Array.from(ctx.favorites || [], String));
    const brands = [...exact.values()];
    for (const id of selected) {
      if (!exact.has(id) && directory.has(id)) brands.push(directory.get(id));
    }
    brands.sort((a, b) => brandCollator.compare(nameOf(a), nameOf(b)));
    const history = node('section', 'fp-history');
    const tabs = node('div', 'fp-tabs');
    const results = node('div', 'fp-brand-results');
    const namesBody = node('div', 'fp-brand-scroll');
    const alphabet = node('nav', 'fp-alphabet');
    alphabet.setAttribute('aria-label', uiText('品牌字母索引', 'Brand index'));
    const pendingBatches = new Map();
    const batchSize = 20;
    const minimumRowHeight = 36;
    let scrollFrame = 0;
    namesBody.addEventListener('scroll', () => {
      ui.scroll = namesBody.scrollTop;
      if (!scrollFrame && pendingBatches.size) {
        scrollFrame = requestAnimationFrame(() => {
          scrollFrame = 0;
          mountNearbyBrands();
        });
      }
    }, { passive: true });
    namesBody.addEventListener('focusin', mountNearbyBrands);
    results.append(alphabet, namesBody);

    function remember(key, action) {
      ui.focusKey = key;
      action();
    }

    function activeKey(control, key) {
      control.dataset.panelFocus = key;
      return control;
    }

    function focusControl(key, options) {
      root.querySelector(`[data-panel-focus="${CSS.escape(key)}"]`)?.focus(options);
    }

    function paintHistory() {
      history.replaceChildren();
      const candidates = array(ctx.recent).map(String).filter((id) => exact.has(id) || directory.has(id)).slice(0, 4);
      history.hidden = !candidates.length;
      if (!candidates.length) return;
      const title = node('div', 'fp-history-title');
      title.append(node('h3', '', uiText('最近使用', 'Recently used')), activeKey(button('fp-clear-history', uiText('清空', 'Clear'), () =>
        remember('all', () => ctx.clearRecent())), 'clear-recent'));
      history.append(title);
      const chips = node('div', 'fp-history-chips');
      for (const id of candidates) {
        const option = { ...directory.get(id), ...exact.get(id) };
        const accessible = (exact.has(id) && option.available !== false) || selected.has(id);
        const chip = node('div', 'fp-history-chip');
        const choose = button('fp-recent-use', nameOf(option), () =>
          remember(`recent-${id}`, () => ctx.toggleBrand(id)));
        choose.disabled = !accessible;
        choose.setAttribute('aria-pressed', String(selected.has(id)));
        const remove = button('fp-recent-delete', '×', () =>
          remember('clear-recent', () => ctx.removeRecent(id)));
        choose.title = accessible ? nameOf(option) : uiText(`${nameOf(option)} · 当前结果中不可用`, `${nameOf(option)} · Unavailable with these filters`);
        remove.setAttribute('aria-label', uiText(`移除最近使用的${nameOf(option)}`, `Remove ${nameOf(option)} from recent brands`));
        chip.append(activeKey(choose, `recent-${id}`), remove);
        chips.append(chip);
      }
      history.append(chips);
    }

    function paintTabs() {
      tabs.replaceChildren();
      for (const [key, label] of [['all', uiText('全部品牌', 'All brands')], ['favorites', uiText('我的收藏', 'Favorites')]]) {
        const control = button('fp-tab', label, () => {
          ui.tab = key;
          ui.scroll = 0;
          paintTabs();
          paintBrands();
          focusControl(key);
        });
        control.setAttribute('aria-pressed', String(ui.tab === key));
        tabs.append(activeKey(control, key));
      }
      if (selected.size && ctx.clearSelectedBrands) {
        tabs.append(button('fp-clear-brands', uiText('清除已选品牌', 'Clear selected brands'),
          () => remember('search', ctx.clearSelectedBrands)));
      }
    }

    function rowFor(option) {
      const id = idOf(option);
      const name = nameOf(option);
      const isSelected = selected.has(id);
      const available = option.available !== false || isSelected;
      const row = node('div', `fp-brand-row${isSelected ? ' is-selected' : ''}${available ? '' : ' is-unavailable'}`);
      const label = node('label', 'fp-brand-label');
      const check = node('input', 'fp-brand-check');
      check.type = 'checkbox';
      check.checked = isSelected;
      check.disabled = !available;
      check.addEventListener('change', () => remember(`brand-${id}`, () => ctx.toggleBrand(id)));
      const brandName = node('span', 'fp-brand-name', name);
      brandName.title = name;
      label.append(activeKey(check, `brand-${id}`), brandName);
      if (!available) {
        label.title = uiText('当前条件下没有匹配的物料', 'No materials match these filters');
        check.setAttribute('aria-label', uiText(`${name}，当前条件下没有匹配的物料`, `${name}, unavailable with these filters`));
      }
      const favorite = favorites.has(id);
      const star = button('fp-brand-star', favorite ? '★' : '☆', () =>
        remember(`favorite-${id}`, () => ctx.toggleFavorite(id)));
      star.setAttribute('aria-label', favorite ? uiText(`取消收藏${name}`, `Remove ${name} from favorites`) : uiText(`收藏${name}`, `Add ${name} to favorites`));
      star.setAttribute('aria-pressed', String(favorite));
      star.title = favorite ? uiText('取消收藏', 'Remove from favorites') : uiText('收藏品牌', 'Add to favorites');
      row.append(label, activeKey(star, `favorite-${id}`));
      return row;
    }

    function mountBatch(batch) {
      const options = pendingBatches.get(batch);
      pendingBatches.delete(batch);
      batch.append(...options.map(rowFor));
    }

    function mountNearbyBrands() {
      if (!pendingBatches.size || !namesBody.isConnected) return;
      const viewport = namesBody.getBoundingClientRect();
      const buffer = 160;
      const nearby = [...pendingBatches.keys()].filter((batch) => {
        const bounds = batch.getBoundingClientRect();
        return bounds.bottom >= viewport.top - buffer && bounds.top <= viewport.bottom + buffer;
      });
      for (const batch of nearby) mountBatch(batch);
    }

    function appendBrandRows(options) {
      for (let start = 0; start < options.length; start += batchSize) {
        const items = options.slice(start, start + batchSize);
        const batch = node('div');
        // Reserve space for every brand so scrolling and the alphabet can reach unloaded groups.
        batch.style.minHeight = `${items.length * minimumRowHeight}px`;
        pendingBatches.set(batch, items);
        namesBody.append(batch);
      }
    }

    function paintBrands() {
      pendingBatches.clear();
      namesBody.replaceChildren();
      alphabet.replaceChildren();
      const needle = normal(ui.query);
      const scoped = ui.tab === 'favorites' ? brands.filter((brand) => favorites.has(idOf(brand))) : brands;
      alphabet.hidden = Boolean(needle);
      history.hidden = Boolean(needle) || !history.hasChildNodes();
      if (needle) {
        const matches = matchBrands(scoped, needle);
        appendBrandRows(matches);
        if (!matches.length) {
          namesBody.append(placeholder(ui.tab === 'favorites' ? uiText('我的收藏里没有匹配的品牌', 'No matching favorites') :
            uiText('没有匹配的品牌', 'No matching brands')));
        }
      } else {
        const groups = new Map();
        const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#';
        for (const brand of scoped) {
          const letter = brandInitial(nameOf(brand));
          if (!groups.has(letter)) groups.set(letter, []);
          groups.get(letter).push(brand);
        }
        for (const letter of letters) {
          const group = groups.get(letter);
          const heading = node('h3', 'fp-letter-heading', letter);
          const jump = button('fp-letter-jump', letter, () => {
            namesBody.scrollTop += heading.getBoundingClientRect().top - namesBody.getBoundingClientRect().top - 5;
            mountNearbyBrands();
            ui.letter = letter;
            for (const sibling of alphabet.children) {
              sibling.setAttribute('aria-pressed', String(sibling === jump));
            }
          });
          jump.disabled = !group;
          jump.setAttribute('aria-label', uiText(`跳到品牌分组 ${letter}`, `Jump to brands under ${letter}`));
          jump.setAttribute('aria-pressed', String(Boolean(group && ui.letter === letter)));
          alphabet.append(jump);
          if (!group) continue;
          namesBody.append(heading);
          appendBrandRows(group);
        }
        if (!scoped.length) namesBody.append(placeholder(ui.tab === 'favorites' ? uiText('当前范围没有已收藏品牌', 'No favorite brands in these results') :
          uiText('当前范围没有品牌', 'No brands in these results')));
      }
      namesBody.scrollTop = ui.scroll || 0;
      mountNearbyBrands();
    }

    const form = searchBox(ui.query, uiText('搜索品牌', 'Search brands'), (quote) => {
      if (normal(quote) !== normal(ui.query)) ui.scroll = 0;
      ui.query = quote;
      paintBrands();
    }, uiText('清除品牌搜索', 'Clear brand search'));
    root.append(form, history, tabs, results);
    paintHistory();
    paintTabs();
    paintBrands();
    queueMicrotask(() => {
      namesBody.scrollTop = ui.scroll || 0;
      mountNearbyBrands();
      if (ui.focusKey) {
        const brandId = /^(?:brand|favorite)-(.+)$/.exec(ui.focusKey)?.[1];
        const batch = brandId && [...pendingBatches].find(([, options]) => options.some((option) => idOf(option) === brandId));
        if (batch) mountBatch(batch[0]);
        focusControl(ui.focusKey, { preventScroll: true });
      }
      ui.focusKey = null;
    });
  }

  function colorsPanel(root, ctx) {
    const catalog = new Map(array(ctx.seed.colors).map((option) => [idOf(option), option]));
    const selected = new Set(array(ctx.state.colors).map(String));
    const current = new Map(array(ctx.facets.colors).map((option) => [idOf(option), option]));
    for (const id of selected) if (!current.has(id) && catalog.has(id)) current.set(id, catalog.get(id));
    const grid = node('div', 'fp-color-grid');
    root.append(grid);
    for (const [id, option] of current) {
      const data = { ...catalog.get(id), ...option };
      const control = button('fp-color-button', '', () => ctx.toggleColor(id));
      control.dataset.panelFocus = 'color-' + id;
      control.setAttribute('aria-pressed', String(selected.has(id)));
      control.disabled = data.available === false && !selected.has(id);
      const swatch = node('span', 'fp-swatch');
      const picture = icon(data.icon, 'fp-swatch-image');
      if (picture) swatch.append(picture);
      control.append(swatch, node('span', 'fp-color-label', nameOf(data)));
      grid.append(control);
    }
    if (!current.size) grid.append(placeholder(uiText('当前范围没有色系', 'No colors in these results')));
  }

  function render(kind, ctx) {
    if (!names[kind]) throw new Error(`Unknown filter panel: ${kind}`);
    const active = document.activeElement;
    const focusKey = active?.closest(`.fp-panel-${kind}`) ? active.dataset.panelFocus : null;
    const caret = focusKey && active.matches('input[type="search"]') ? [active.selectionStart, active.selectionEnd] : null;
    if (!stateByPanel.has(kind)) stateByPanel.set(kind, { query: kind === 'fields' ? '' : null, tab: 'all' });
    const ui = stateByPanel.get(kind);
    const combined = kind === 'category';
    const panelName = combined ? uiText('分类与筛选项', 'Category and filters') : names[kind];
    const panel = node('section', `filter-panel fp-panel-${kind}`);
    panel.setAttribute('aria-label', panelName);
    const head = node('header', 'fp-head');
    const close = button('fp-close', '×', ctx.close);
    close.dataset.panelFocus = 'close';
    close.setAttribute('aria-label', uiText(`关闭${panelName}面板`, `Close ${panelName.toLowerCase()} panel`));
    head.append(node('h2', '', names[kind]), close);
    panel.append(head);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        ctx.close();
      }
    });
    const renderers = { category: categoryPanel, fields: fieldsPanel, brands: brandPanel, colors: colorsPanel };
    if (combined) categoryAndFieldsPanel(panel, head, ctx, ui);
    else renderers[kind](panel, ctx, ui);
    if (focusKey) queueMicrotask(() => {
      if (!panel.isConnected || panel.contains(document.activeElement)) return;
      const control = Array.from(panel.querySelectorAll('[data-panel-focus]'))
        .find((element) => element.dataset.panelFocus === focusKey && element.getClientRects().length);
      control?.focus({ preventScroll: true });
      if (control && caret) control.setSelectionRange(...caret);
    });
    return panel;
  }

  if (window.DemoSeed && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => indexProfessionalFields(window.DemoSeed));
  }
  window.MaterialPanels = { render, matchBrands, reset: (kind) => stateByPanel.delete(kind) };
}());

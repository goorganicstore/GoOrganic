/* GoOrganic Shared Smart Search & Relevance Utility
 * Loaded as a classic script in home.html and index.html (attaches window.GoOrganicSearch).
 */
(function (globalScope) {
  'use strict';

  var RECENT_KEY = 'goorganic_recent_searches';

  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[-_/,]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokenizeQuery(query) {
    var norm = normalizeText(query);
    if (!norm) return [];
    return norm.split(' ').filter(Boolean);
  }

  function scoreProductMatch(product, tokens, rawNorm) {
    if (!product || !tokens || !tokens.length) return 0;

    var nameNorm = normalizeText(product.name);
    var catNorm = normalizeText(product.categoryName || product.category || '');
    var tagNorm = normalizeText(product.tag || '');
    var unitNorm = normalizeText(product.unit || '');
    var descNorm = normalizeText(product.desc || '');
    var fullText = (nameNorm + ' ' + catNorm + ' ' + tagNorm + ' ' + unitNorm + ' ' + descNorm).trim();
    var compactText = fullText.replace(/\s+/g, '');

    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (fullText.indexOf(tok) === -1 && compactText.indexOf(tok) === -1) {
        return -1;
      }
    }

    var score = 1;
    if (nameNorm === rawNorm) score += 140;
    else if (nameNorm.indexOf(rawNorm) === 0) score += 80;
    else if (nameNorm.indexOf(rawNorm) !== -1) score += 45;

    var allInName = true;
    for (var j = 0; j < tokens.length; j++) {
      var t = tokens[j];
      var inName = nameNorm.indexOf(t) !== -1;
      if (!inName) {
        allInName = false;
      } else {
        if (nameNorm.indexOf(t) === 0 || nameNorm.indexOf(' ' + t) !== -1) {
          score += 18;
        } else {
          score += 10;
        }
      }
      if (catNorm.indexOf(t) !== -1) score += 14;
      if (tagNorm.indexOf(t) !== -1) score += 12;
      if (unitNorm.indexOf(t) !== -1 || unitNorm.replace(/\s+/g, '').indexOf(t) !== -1) score += 10;
      if (descNorm.indexOf(t) !== -1) score += 5;
    }

    if (allInName) score += 30;
    if (product.inStock !== false) score += 8;
    if (product.isFeatured) score += 3;
    if (product.isBestseller) score += 2;
    return score;
  }

  function searchProducts(products, query, options) {
    var list = Array.isArray(products) ? products : [];
    var rawNorm = normalizeText(query);
    var tokens = tokenizeQuery(rawNorm);
    if (!tokens.length) return list.slice();

    var scored = [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      var s = scoreProductMatch(p, tokens, rawNorm);
      if (s >= 0) {
        scored.push({ item: p, score: s });
      }
    }

    scored.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return String(a.item.name || '').localeCompare(String(b.item.name || ''));
    });

    var limit = options && options.limit > 0 ? options.limit : 0;
    var out = scored.map(function (entry) { return entry.item; });
    return limit ? out.slice(0, limit) : out;
  }

  function searchCategories(categories, query, options) {
    var list = Array.isArray(categories) ? categories : [];
    var rawNorm = normalizeText(query);
    var tokens = tokenizeQuery(rawNorm);
    if (!tokens.length) return [];

    var scored = [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      var nameNorm = normalizeText(c.name);
      var descNorm = normalizeText(c.desc || '');
      var hay = (nameNorm + ' ' + descNorm).trim();
      var ok = true;
      for (var j = 0; j < tokens.length; j++) {
        if (hay.indexOf(tokens[j]) === -1) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      var score = nameNorm === rawNorm ? 100 : nameNorm.indexOf(rawNorm) === 0 ? 60 : nameNorm.indexOf(rawNorm) !== -1 ? 30 : 10;
      scored.push({ item: c, score: score });
    }

    scored.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return String(a.item.name || '').localeCompare(String(b.item.name || ''));
    });

    var limit = options && options.limit > 0 ? options.limit : 0;
    var out = scored.map(function (entry) { return entry.item; });
    return limit ? out.slice(0, limit) : out;
  }

  function escapeBasicHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function highlightMatch(text, query) {
    var raw = String(text == null ? '' : text);
    var tokens = tokenizeQuery(query)
      .filter(function (t) { return t.length >= 2; })
      .sort(function (a, b) { return b.length - a.length; });
    if (!tokens.length) return escapeBasicHtml(raw);

    var escapedTokens = tokens.map(function (t) {
      return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    });
    var re = new RegExp('(' + escapedTokens.join('|') + ')', 'gi');

    var out = '';
    var lastIdx = 0;
    var match;
    while ((match = re.exec(raw)) !== null) {
      if (match.index > lastIdx) {
        out += escapeBasicHtml(raw.slice(lastIdx, match.index));
      }
      out += '<mark class="search-hl">' + escapeBasicHtml(match[0]) + '</mark>';
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx < raw.length) {
      out += escapeBasicHtml(raw.slice(lastIdx));
    }
    return out;
  }

  function readRecentSearches() {
    try {
      var parsed = JSON.parse(sessionStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter(function (s) { return typeof s === 'string' && s.trim(); }) : [];
    } catch {
      return [];
    }
  }

  function recordRecentSearch(term) {
    var clean = String(term || '').trim().slice(0, 60);
    if (!clean) return readRecentSearches();
    var list = readRecentSearches().filter(function (item) {
      return item.toLowerCase() !== clean.toLowerCase();
    });
    list.unshift(clean);
    list = list.slice(0, 5);
    try {
      sessionStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch {
      // Ignore storage errors
    }
    return list;
  }

  function clearRecentSearches() {
    try {
      sessionStorage.removeItem(RECENT_KEY);
    } catch {
      // Ignore storage errors
    }
    return [];
  }

  globalScope.GoOrganicSearch = {
    normalizeText: normalizeText,
    tokenizeQuery: tokenizeQuery,
    searchProducts: searchProducts,
    searchCategories: searchCategories,
    highlightMatch: highlightMatch,
    readRecentSearches: readRecentSearches,
    recordRecentSearch: recordRecentSearch,
    clearRecentSearches: clearRecentSearches
  };
})(typeof window !== 'undefined' ? window : globalThis);

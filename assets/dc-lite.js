/*!
 * dc-lite — a tiny runtime for INSCIENCE static pages.
 * Renders the page template (holes {{ }}, <sc-if>, <sc-for>) with the page's
 * Component logic and patches the DOM with morphdom on every state change.
 */
(function () {
  'use strict';
  var VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, source: 1, track: 1, wbr: 1 };
  var BOOL = { disabled: 1, checked: 1, hidden: 1, selected: 1, readonly: 1, required: 1, open: 1, multiple: 1, autofocus: 1 };
  var HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  var WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escA(s) { return esc(s).replace(/"/g, '&quot;'); }

  function resolve(path, scope) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (path === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(path)) return parseFloat(path);
    if (/^(['"]).*\1$/.test(path)) return path.slice(1, -1);
    var parts = path.split('.'), v = scope;
    for (var i = 0; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }
  function interp(str, scope) {
    return str.replace(HOLE, function (_, p) { var v = resolve(p, scope); return v == null ? '' : String(v); });
  }

  function DCLogic(props) { this.props = props || {}; this.state = undefined; }
  DCLogic.prototype.setState = function (partial) {
    var p = typeof partial === 'function' ? partial(this.state, this.props) : partial;
    this.state = Object.assign({}, this.state || {}, p || {});
    this.__schedule && this.__schedule();
  };
  DCLogic.prototype.forceUpdate = function () { this.__schedule && this.__schedule(); };
  DCLogic.prototype.renderVals = function () { return {}; };

  function boot() {
    var tpl = document.getElementById('dc-template');
    var root = document.getElementById('dc-root');
    var src = document.getElementById('dc-logic');
    if (!tpl || !root) return;
    var props = {};
    try {
      var decl = JSON.parse(src.getAttribute('data-props') || '{}');
      Object.keys(decl).forEach(function (k) { if (k.charAt(0) !== '$' && decl[k] && 'default' in decl[k]) props[k] = decl[k]['default']; });
    } catch (e) {}
    var Component = new Function('DCLogic', src.textContent + '\n;return Component;')(DCLogic);
    var comp = new Component(props);
    comp.props = comp.props || props;
    var handlers = {}, hid = 0;

    function renderNodes(nodes, scope) {
      var out = '';
      for (var i = 0; i < nodes.length; i++) out += renderNode(nodes[i], scope);
      return out;
    }
    function renderNode(n, scope) {
      if (n.nodeType === 3) return esc(interp(n.nodeValue, scope));
      if (n.nodeType !== 1) return '';
      var tag = n.localName;
      if (tag === 'sc-if') {
        var cond = resolve((n.getAttribute('value') || '').replace(/^\s*\{\{|\}\}\s*$/g, ''), scope);
        return cond ? renderNodes(n.childNodes, scope) : '';
      }
      if (tag === 'sc-for') {
        var list = resolve((n.getAttribute('list') || '').replace(/^\s*\{\{|\}\}\s*$/g, ''), scope) || [];
        var as = n.getAttribute('as') || 'item', s = '';
        for (var j = 0; j < list.length; j++) {
          var child = Object.create(scope); child[as] = list[j]; child.$index = j;
          s += renderNodes(n.childNodes, child);
        }
        return s;
      }
      var html = '<' + tag;
      for (var a = 0; a < n.attributes.length; a++) {
        var at = n.attributes[a], name = at.name, val = at.value;
        if (name.indexOf('hint-') === 0) continue;
        var m = val.match(WHOLE);
        if (m) {
          var raw = resolve(m[1], scope);
          if (name.indexOf('on') === 0) {
            if (typeof raw === 'function') { var id = 'h' + (hid++); handlers[id] = raw; html += ' data-dc-' + name + '="' + id + '"'; }
            continue;
          }
          if (raw == null) continue;
          if (BOOL[name]) { if (raw) html += ' ' + name; continue; }
          html += ' ' + name + '="' + escA(raw) + '"';
        } else {
          if (name.indexOf('on') === 0) continue;
          html += ' ' + name + '="' + escA(val.indexOf('{{') > -1 ? interp(val, scope) : val) + '"';
        }
      }
      html += '>';
      if (VOID[tag]) return html;
      var kids = tag === 'template' ? n.content.childNodes : n.childNodes;
      return html + renderNodes(kids, scope) + '</' + tag + '>';
    }

    var queued = false;
    function render() {
      queued = false;
      handlers = {}; hid = 0;
      var vals = comp.renderVals() || {};
      var html = renderNodes(tpl.content.childNodes, vals);
      var next = root.cloneNode(false);
      next.innerHTML = html;
      window.morphdom(root, next, {
        childrenOnly: true,
        onBeforeElUpdated: function (from, to) {
          if (from === document.activeElement && (from.tagName === 'INPUT' || from.tagName === 'TEXTAREA') && from.value === to.getAttribute('value')) {
            for (var i = 0; i < to.attributes.length; i++) if (to.attributes[i].name !== 'value') from.setAttribute(to.attributes[i].name, to.attributes[i].value);
            return false;
          }
          return true;
        }
      });
    }
    comp.__schedule = function () { if (!queued) { queued = true; (window.queueMicrotask || setTimeout)(render); } };

    ['click', 'input', 'change', 'submit', 'keydown'].forEach(function (type) {
      document.addEventListener(type, function (e) {
        var attr = 'data-dc-on' + type;
        var el = e.target && e.target.closest ? e.target.closest('[' + attr + ']') : null;
        if (!el) return;
        var fn = handlers[el.getAttribute(attr)];
        if (fn) fn.call(comp, e);
      }, type === 'click' ? false : true);
    });

    render();
    if (typeof comp.componentDidMount === 'function') comp.componentDidMount();
    window.addEventListener('pagehide', function () { if (typeof comp.componentWillUnmount === 'function') comp.componentWillUnmount(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();

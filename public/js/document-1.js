(function () {
  var mq = window.matchMedia('(max-width: 640px)');
  var sidebar = document.querySelector('.sidebar');
  var wins = [document.getElementById('chat-window'), document.getElementById('group-chat-window')].filter(Boolean);
  var panel = document.getElementById('group-members-panel');
  var backdrop = document.querySelector('.members-backdrop');

  function chatOpen() {
    return wins.some(function (w) { return w.style.display !== 'none' && getComputedStyle(w).display !== 'none'; });
  }
  function sync() {
    if (!sidebar) return;
    var open = mq.matches && chatOpen();
    sidebar.classList.toggle('hidden', open);
    if (!panel) return;
    if (mq.matches) {
      if (!panel.dataset.mobile) {
        panel.dataset.desktopHidden = String(panel.classList.contains('hidden'));
        panel.dataset.mobile = '1';
        panel.classList.toggle('hidden', true);
      }
      if (!open || !document.getElementById('group-chat-window')?.getClientRects().length) {
        panel.classList.toggle('hidden', true);
      }
      panel.inert = panel.classList.contains('hidden');
    } else if (panel.dataset.mobile) {
      panel.classList.toggle('hidden', panel.dataset.desktopHidden === 'true');
      panel.inert = false;
      delete panel.dataset.mobile;
      delete panel.dataset.desktopHidden;
    }
  }

  if ('MutationObserver' in window) {
    var mo = new MutationObserver(sync);
    wins.forEach(function (w) { mo.observe(w, { attributes: true, attributeFilter: ['style', 'class'] }); });
  }
  if (mq.addEventListener) mq.addEventListener('change', sync); else mq.addListener(sync);
  window.addEventListener('resize', sync);
  sync();

  if (panel && mo) mo.observe(panel, {attributes:true, attributeFilter:['class']});
  if (backdrop && panel) backdrop.addEventListener('click', function () {
    panel.classList.toggle('hidden', true);

  });

  // Esc закрывает панель участников на мобилке (модалки закрываются своим кодом)
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && !document.querySelector('.modal-overlay[aria-modal=true], :popover-open') && mq.matches && panel && !panel.classList.contains('hidden')) {
      e.preventDefault();
      panel.classList.add('hidden');
      document.getElementById('btn-toggle-members')?.focus({preventScroll:true});
    }
  });
})();

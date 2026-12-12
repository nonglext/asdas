'use strict';
(() => {
  const card = $('quick-profile');
  const isAdmin = id => ['rich','people'].includes(id);
  function place(panel, anchor, leftAligned = false) {
    const box = anchor.getBoundingClientRect();
    if (panel === card) card.style.maxHeight = Math.max(140, box.top - 16) + 'px';
    const x = leftAligned ? box.left : box.right - panel.offsetWidth;
    const y = box.top - panel.offsetHeight - 8;
    panel.style.left = Math.max(8, Math.min(x, innerWidth - panel.offsetWidth - 8)) + 'px';
    panel.style.top = Math.max(8, y >= 8 ? y : Math.min(box.bottom + 8, innerHeight - panel.offsetHeight - 8)) + 'px';
  }
  function decorate(row, user) {
    renderProfileBadges(row, user);
    if (isAdmin(user.id)) {
      row.hidden = false;
      row.prepend($('profile-admin-badge').firstElementChild.cloneNode(true));
    }
  }
  const trigger = $('me-card');
  let wasOpen = false;
  trigger.addEventListener('pointerdown', () => { wasOpen = card.matches(':popover-open'); });
  card.addEventListener('toggle', () => {
    trigger.setAttribute('aria-expanded', String(card.matches(':popover-open')));
  });
  new MutationObserver(() => {
    if (!$('app-screen').classList.contains('active')) card.hidePopover();
  }).observe($('app-screen'), {attributes:true, attributeFilter:['class']});
  window.profileTools = {
    isAdmin, decorate,
    open(event) {
      const close = card.matches(':popover-open') || (event?.detail && wasOpen);
      wasOpen = false;
      if (close) { card.hidePopover(); return; }
      const user = state.me;
      if (!user) return;
      paintProfileBanner($('quick-banner'), user);
      renderAvWithDot($('quick-avatar'), user.nickname || user.id, user.avatar, true);
      $('quick-name').textContent = user.nickname || user.id;
      $('quick-id').textContent = '@' + user.id;
      $('quick-status').textContent = user.status || 'В сети';
      $('quick-bio').textContent = user.bio || '';
      decorate($('quick-badges'), user);
      $('quick-copy-label').textContent = 'Скопировать ID';
      card.showPopover();
      card.scrollTop = 0;
      place(card, $('me-card'), true);
      $('quick-edit').focus({preventScroll:true});
    }
  };
  for (const [id, action] of [['quick-edit',openEditProfileModal],['quick-settings',()=> $('btn-settings').click()]]) {
    $(id).onclick = () => { card.hidePopover(); action(); };
  }
  $('quick-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(state.me.id);
      $('quick-copy-label').textContent = 'ID скопирован';
    } catch { $('quick-copy-label').textContent = state.me.id; }
  };

  const panel = $('tone-panel'), square = $('tone-square'), hue = $('tone-hue'), hex = $('tone-hex');
  let field, s, v, h = 0;
  function paint() {
    square.style.setProperty('--tone', 'hsl(' + h + ' 100% 50%)');
    square.style.setProperty('--x', s*100 + '%');
    square.style.setProperty('--y', (1-v)*100 + '%');
    square.setAttribute('aria-label', 'Насыщенность ' + Math.round(s*100) + '%, яркость ' + Math.round(v*100) + '%. Управление стрелками');
    hue.value = h;
  }
  function loadColor(value) {
    const [r,g,b] = value.slice(1).match(/../g).map(x => parseInt(x,16)/255);
    v = Math.max(r,g,b);
    const d = v - Math.min(r,g,b);
    s = v ? d/v : 0;
    if (d) h = (360 + 60*(v===r ? (g-b)/d : v===g ? 2+(b-r)/d : 4+(r-g)/d))%360;
    paint();
  }
  function commit(color, fromHex=false) {
    if (field.disabled) return;
    field.value = color;
    if (!fromHex) hex.value = color.slice(1);
    hex.removeAttribute('aria-invalid');
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function slide() {
    const rgb = [5,3,1].map(n=>{
      const k = (n+h/60)%6;
      return Math.round(255*v*(1-s*Math.max(0,Math.min(k,4-k,1)))).toString(16).padStart(2,'0');
    });
    paint();
    commit('#'+rgb.join(''));
  }
  const clamp = x=> Math.min(1,Math.max(0,x));
  function drag(e) {
    const rect = square.getBoundingClientRect();
    s = clamp((e.clientX-rect.left)/rect.width);
    v = clamp(1-(e.clientY-rect.top)/rect.height);
    slide();
  }
  square.onpointerdown = e=>{square.setPointerCapture(e.pointerId); drag(e)};
  square.onpointermove = e=>{if(square.hasPointerCapture(e.pointerId)) drag(e)};
  square.onkeydown = e=>{
    const delta = {ArrowUp:[0,1],ArrowDown:[0,-1],ArrowRight:[1,0],ArrowLeft:[-1,0]}[e.key];
    if (!delta) return;
    e.preventDefault();
    const step = e.shiftKey ? .1 : .01;
    s = clamp(s+step*delta[0]); v = clamp(v+step*delta[1]); slide();
  };
  hue.oninput = ()=>{h=Number(hue.value);slide()};
  hex.oninput = ()=>{
    const value = hex.value.trim().replace(/^#/,'');
    if (hex.value !== value) hex.value = value;
    if (!/^[0-9a-f]{6}$/i.test(value)) return hex.setAttribute('aria-invalid','true');
    loadColor('#'+value); commit('#'+value,true);
  };
  for (const color of ['#c5c5c5','#28282b','#c4b3d3','#b2d5d3','#c6d7b7']) {
    const btn = document.createElement('button');
    btn.type='button'; btn.title=color; btn.style.background=color;
    btn.onclick=()=>{loadColor(color);commit(color)};
    $('tone-swatches').append(btn);
  }
  const drop = $('tone-drop');
  drop.hidden = !window.EyeDropper;
  drop.onclick = async ()=>{
    const target = field;
    try {
      const {sRGBHex} = await new EyeDropper().open();
      if (field===target && panel.matches(':popover-open')) {loadColor(sRGBHex);commit(sRGBHex)}
    } catch(e) { if(e.name!=='AbortError') drop.title='Пипетка недоступна'; }
  };
  for (const input of document.querySelectorAll('.profile-color-fields input')) {
    input.setAttribute('aria-haspopup','dialog');
    input.onclick = e=>{
      e.preventDefault();
      field=input; h=0; loadColor(input.value);
      hex.value=input.value.slice(1); hex.removeAttribute('aria-invalid');
      panel.showPopover(); place(panel,input);
      hex.focus({preventScroll:true}); hex.select();
    };
  }
  document.addEventListener('keydown',e=>{
    const active = panel.matches(':popover-open') ? panel : card.matches(':popover-open') ? card : null;
    if (!active) return;
    if (e.key==='Escape' || (active===panel && e.key==='Enter' && e.target===hex)) {
      e.preventDefault(); e.stopImmediatePropagation();
      if(e.key==='Enter' && hex.hasAttribute('aria-invalid')) return;
      active.hidePopover();
      (active===panel ? field : $('me-card')).focus({preventScroll:true});
    }
  },true);
  window.addEventListener('resize',()=>{
    if(card.matches(':popover-open')) place(card,$('me-card'),true);
    if(panel.matches(':popover-open')) place(panel,field);
  });
  $('edit-profile-modal').querySelector('.modal-box').addEventListener('scroll',()=>{
    if(panel.matches(':popover-open')) place(panel,field);
  });
})();

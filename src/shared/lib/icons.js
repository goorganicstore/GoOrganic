/* Clean Lucide-style inline SVG icon pack + Carrot Mascot for GoOrganic */
(function (global) {
  'use strict';

  const ICONS = {
    package: '<path d="M16.5 9.4 7.55 4.24"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.29 7 12 12 20.71 7"/><line x1="12" y1="22" x2="12" y2="12"/>',
    truck: '<rect x="1" y="3" width="15" height="13" rx="2"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
    'credit-card': '<rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/>',
    'rotate-ccw': '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
    'heart-filled': '<path fill="currentColor" d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
    headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
    phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><polyline points="22,6 12,13 2,6"/>',
    'map-pin': '<path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    'shopping-bag': '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    'file-text': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
    'arrow-left': '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
    'refresh-cw': '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
    menu: '<line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/>'
  };

  function svg(name, size, className) {
    const body = ICONS[name] || ICONS.leaf;
    const px = size || 18;
    const cls = className ? ' ' + className : '';
    return (
      '<svg class="ui-icon' + cls + '" width="' + px + '" height="' + px +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"' +
      ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      body +
      '</svg>'
    );
  }

  function carrotMascot(mood, size) {
    const px = size || 112;
    if (mood === 'crying') {
      return (
        '<div class="carrot-mascot carrot-mascot--crying" aria-hidden="true">' +
          '<svg width="' + px + '" height="' + px + '" viewBox="0 0 140 140" fill="none">' +
            '<ellipse cx="70" cy="128" rx="30" ry="6" fill="#dce5d3" opacity="0.7"/>' +
            '<g class="carrot-body-sob">' +
              /* Drooping leafy stems */
              '<path d="M68 42 C56 30, 42 32, 38 42 C48 40, 58 43, 66 46 Z" fill="#6c8c53"/>' +
              '<path d="M72 42 C84 28, 100 32, 102 42 C92 40, 82 43, 74 46 Z" fill="#4f7736"/>' +
              '<path d="M70 43 C64 26, 74 20, 76 28 C78 34, 74 40, 72 44 Z" fill="#82a366"/>' +
              /* Carrot root */
              '<path d="M46 50 C45 41, 95 41, 94 50 C92 78, 80 116, 70 119 C60 116, 48 78, 46 50 Z" fill="#e9792b" stroke="#c85a17" stroke-width="2.2"/>' +
              /* Highlight & root lines */
              '<path d="M55 56 C55 70, 60 88, 64 98" stroke="#f6a05d" stroke-width="3" stroke-linecap="round" opacity="0.65"/>' +
              '<line x1="78" y1="68" x2="87" y2="68" stroke="#c85a17" stroke-width="2" stroke-linecap="round" opacity="0.45"/>' +
              '<line x1="53" y1="80" x2="61" y2="80" stroke="#c85a17" stroke-width="2" stroke-linecap="round" opacity="0.45"/>' +
              /* Sad droopy eyebrows */
              '<path d="M53 60 Q58 56 63 58" stroke="#532308" stroke-width="2.5" stroke-linecap="round"/>' +
              '<path d="M77 58 Q82 56 87 60" stroke="#532308" stroke-width="2.5" stroke-linecap="round"/>' +
              /* Teary eyes */
              '<circle cx="59" cy="65" r="4.2" fill="#2c1608"/>' +
              '<circle cx="81" cy="65" r="4.2" fill="#2c1608"/>' +
              '<circle cx="60.4" cy="63.6" r="1.5" fill="#ffffff"/>' +
              '<circle cx="82.4" cy="63.6" r="1.5" fill="#ffffff"/>' +
              /* Sad wavy mouth */
              '<path d="M62 80 Q70 74 78 80" stroke="#532308" stroke-width="2.6" stroke-linecap="round" fill="none"/>' +
              /* Droopy arms */
              '<path d="M47 68 Q37 78 40 89" stroke="#c85a17" stroke-width="3.2" stroke-linecap="round" fill="none"/>' +
              '<path d="M93 68 Q103 78 100 89" stroke="#c85a17" stroke-width="3.2" stroke-linecap="round" fill="none"/>' +
              /* Animated teardrops */
              '<path class="carrot-tear carrot-tear--left" d="M56 70 C52 76, 53 83, 56 83 C59 83, 60 76, 56 70 Z" fill="#63b3ed"/>' +
              '<path class="carrot-tear carrot-tear--right" d="M84 70 C80 76, 81 83, 84 83 C87 83, 88 76, 84 70 Z" fill="#63b3ed"/>' +
            '</g>' +
          '</svg>' +
        '</div>'
      );
    }

    return (
      '<div class="carrot-mascot carrot-mascot--excited" aria-hidden="true">' +
        '<svg width="' + px + '" height="' + px + '" viewBox="0 0 140 140" fill="none">' +
          '<ellipse cx="70" cy="128" rx="28" ry="5.5" fill="#d3e3cc" opacity="0.85"/>' +
          /* Sparkles & confetti around the excited carrot */
          '<g class="carrot-sparkles">' +
            '<path d="M24 44 L27 51 L34 54 L27 57 L24 64 L21 57 L14 54 L21 51 Z" fill="#c89b4b"/>' +
            '<path d="M115 36 L117 41 L122 43 L117 45 L115 50 L113 45 L108 43 L113 41 Z" fill="#4f7736"/>' +
            '<circle cx="34" cy="84" r="3.5" fill="#6c8c53"/>' +
            '<circle cx="110" cy="76" r="4" fill="#c89b4b"/>' +
            '<circle cx="102" cy="26" r="2.8" fill="#e9792b"/>' +
            '<circle cx="40" cy="28" r="2.8" fill="#4f7736"/>' +
          '</g>' +
          '<g class="carrot-body-jump">' +
            /* Perky leafy crown */
            '<path d="M68 41 C54 22, 42 18, 46 34 C52 38, 60 40, 66 43 Z" fill="#4f7736"/>' +
            '<path d="M70 40 C66 16, 76 12, 76 32 C74 37, 72 40, 70 42 Z" fill="#2c6e49"/>' +
            '<path d="M72 41 C84 20, 98 20, 94 34 C88 38, 80 40, 74 43 Z" fill="#6c8c53"/>' +
            /* Carrot body */
            '<path d="M46 49 C45 40, 95 40, 94 49 C92 77, 80 113, 70 117 C60 113, 48 77, 46 49 Z" fill="#f17c28" stroke="#c85a17" stroke-width="2.2"/>' +
            '<path d="M55 55 C55 70, 60 88, 64 98" stroke="#f9b06d" stroke-width="3.2" stroke-linecap="round" opacity="0.75"/>' +
            '<line x1="78" y1="67" x2="87" y2="67" stroke="#c85a17" stroke-width="2" stroke-linecap="round" opacity="0.45"/>' +
            /* Happy crescent eyes */
            '<path d="M54 63 Q59 57 64 63" stroke="#3c1b06" stroke-width="2.8" stroke-linecap="round" fill="none"/>' +
            '<path d="M76 63 Q81 57 86 63" stroke="#3c1b06" stroke-width="2.8" stroke-linecap="round" fill="none"/>' +
            /* Rosy cheeks */
            '<ellipse cx="52" cy="69" rx="4.5" ry="2.8" fill="#ff9e8a" opacity="0.8"/>' +
            '<ellipse cx="88" cy="69" rx="4.5" ry="2.8" fill="#ff9e8a" opacity="0.8"/>' +
            /* Big joyful smile */
            '<path d="M60 72 Q70 84 80 72 Z" fill="#7c2808" stroke="#3c1b06" stroke-width="1.8" stroke-linejoin="round"/>' +
            '<path d="M64 77 Q70 80 76 77" stroke="#ff9e8a" stroke-width="2.2" stroke-linecap="round"/>' +
            /* Cheering raised arms */
            '<path d="M47 64 Q33 50 38 38" stroke="#c85a17" stroke-width="3.4" stroke-linecap="round" fill="none"/>' +
            '<path d="M93 64 Q107 50 102 38" stroke="#c85a17" stroke-width="3.4" stroke-linecap="round" fill="none"/>' +
          '</g>' +
        '</svg>' +
      '</div>'
    );
  }

  global.GoOrganicIcons = { svg: svg, ICONS: ICONS, carrotMascot: carrotMascot };
})(typeof window !== 'undefined' ? window : globalThis);

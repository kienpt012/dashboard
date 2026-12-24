// Đặt nền tối/sáng trước khi React vẽ để không chớp trắng.
(function () {
  try {
    var choice = localStorage.getItem('ioc_theme');
    var dark = choice === 'dark' || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.style.background = dark ? '#0e1522' : '#f5f7fb';
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  } catch (error) {}
})();

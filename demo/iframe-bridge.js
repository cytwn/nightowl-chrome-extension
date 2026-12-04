(function () {
  'use strict';
  if (window.parent && window.parent.__nightowlChrome) {
    window.chrome = window.parent.__nightowlChrome;
  }
})();

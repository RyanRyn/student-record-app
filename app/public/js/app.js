/* Example University - Student Records (v2) - progressive enhancements.
   Everything still works without JavaScript; this file only improves UX. */
(function () {
  'use strict';

  // Animate the dashboard bars (widths are set here because the Content
  // Security Policy does not allow inline style attributes).
  document.querySelectorAll('[data-pct]').forEach(function (el) {
    var pct = Math.max(0, Math.min(100, Number(el.getAttribute('data-pct')) || 0));
    window.requestAnimationFrame(function () { el.style.width = pct + '%'; });
  });

  // Filter drop-downs submit the search form straight away.
  document.querySelectorAll('[data-autosubmit]').forEach(function (el) {
    el.addEventListener('change', function () {
      if (el.form) {
        var page = el.form.querySelector('input[name="page"]');
        if (page) page.remove();
        el.form.submit();
      }
    });
  });

  // Delete confirmation dialog. Without JS the link opens /students/:id/delete.
  var modalEl = document.getElementById('deleteModal');
  if (modalEl && window.bootstrap) {
    var modal = window.bootstrap.Modal.getOrCreateInstance(modalEl);
    document.addEventListener('click', function (event) {
      var trigger = event.target.closest('[data-delete-id]');
      if (!trigger) return;
      event.preventDefault();
      var id = trigger.getAttribute('data-delete-id');
      modalEl.querySelector('#deleteForm').setAttribute('action', '/students/' + encodeURIComponent(id) + '/delete');
      // textContent (not innerHTML) so names can never inject markup.
      modalEl.querySelector('[data-field="id"]').textContent = '#' + id;
      modalEl.querySelector('[data-field="name"]').textContent = trigger.getAttribute('data-delete-name') || '';
      modalEl.querySelector('[data-field="email"]').textContent = trigger.getAttribute('data-delete-email') || '';
      modal.show();
    });
  }

  // Client-side validation (the server validates again - never trust the browser).
  document.querySelectorAll('form[data-student-form]').forEach(function (form) {
    form.querySelectorAll('.form-control').forEach(function (input) {
      input.addEventListener('input', function () { input.classList.remove('is-invalid'); });
    });
    form.addEventListener('submit', function (event) {
      if (!form.checkValidity()) {
        event.preventDefault();
        event.stopPropagation();
        form.classList.add('was-validated');
        var firstInvalid = form.querySelector(':invalid');
        if (firstInvalid) firstInvalid.focus();
        return;
      }
      var btn = form.querySelector('[data-submit-once]');
      if (btn) {
        btn.disabled = true;
        btn.insertAdjacentHTML('afterbegin', '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>');
      }
    });
  });

  // Move focus to the server-side error summary so screen readers announce it.
  var summary = document.querySelector('[data-error-summary]');
  if (summary) summary.focus();

  // Success messages close themselves after 6 seconds.
  document.querySelectorAll('[data-flash].alert-success').forEach(function (el) {
    setTimeout(function () {
      if (window.bootstrap) window.bootstrap.Alert.getOrCreateInstance(el).close();
    }, 6000);
  });
})();

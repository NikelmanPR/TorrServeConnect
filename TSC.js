(function () {
    'use strict';
    var VERSION = '1.2.2';
    var RELEASES = 'https://github.com/NikelmanPR/TorrServeConnect/releases';
    var DOWNLOAD = 'https://github.com/NikelmanPR/TorrServeConnect/releases/latest/download/TSConnect.apk';
    var FLAG = '__TSC_UNIVERSAL_LOADED__';
    var ID = 'ru.yourok.torrserve';
    var CONTROL = 'http://127.0.0.1:17866';
    var SERVER = 'http://127.0.0.1:8090';
    var START = 'torrserve://' + ID + '/tsc/start';
    var pending = Object.create(null), seq = 770000;
    var bridge = false, identified = false, busy = false;
    var attempted = false, missing = false, state = null;
    var known = false, lastStart = 0, playerSession = false;

    function notice(text, color) {
        try {
            Lampa.Noty.show(text);
            var nodes = document.querySelectorAll('.noty');
            if (nodes.length) {
                nodes[nodes.length - 1].style.setProperty('background-color', color, 'important');
                nodes[nodes.length - 1].style.setProperty('color', '#fff', 'important');
            }
        } catch (_) {}
    }

    function installBridge() {
        if (bridge) return true;
        if (!window.AndroidJS || !AndroidJS.httpReq || !AndroidJS.getResp ||
            !Lampa.Android || !Lampa.Android.httpCall) return false;
        var original = Lampa.Android.httpCall;
        Lampa.Android.httpCall = function (id, result) {
            var cb = pending[String(id)];
            if (!cb) return original.apply(this, arguments);
            delete pending[String(id)];
            var body = '';
            try { body = AndroidJS.getResp(String(id)) || ''; } catch (_) {}
            cb(String(result || ''), String(body));
        };
        bridge = true;
        return true;
    }

    function request(base, path, callback) {
        if (!installBridge()) return callback('error', '');
        var id = ++seq;
        var timer = setTimeout(function () {
            if (pending[id]) {
                delete pending[id];
                callback('error', '');
            }
        }, 6500);
        pending[id] = function (status, body) {
            clearTimeout(timer);
            callback(status, body);
        };
        try {
            AndroidJS.httpReq(JSON.stringify({
                url: base + path, method: 'GET', timeout: 5000
            }), id);
        } catch (_) {
            clearTimeout(timer);
            delete pending[id];
            callback('error', '');
        }
    }

    function control(path, cb) {
        request(CONTROL, path, cb || function () {});
    }

    function start() {
        if (Date.now() - lastStart < 10000) return;
        lastStart = Date.now();
        try { AndroidJS.openBrowser(START); } catch (_) {}
    }

    function compatible(body) {
        body = body.trim();
        return body === 'TSConnect/' + ID + ';protocol=1' ||
            /^TSConnect\/1\.0\.[0-4]$/.test(body);
    }

    function heartbeat() {
        if (identified && !document.hidden) control('/heartbeat');
    }

    function endPlayerSession() {
        if (!playerSession) return;
        playerSession = false;
        control('/player/end');
    }

    var rutorBusy = false, rutorEpoch = 0;
    var rutorNotice = null, rutorFailed = false;
    var startupNoticePending = false, startupNoticeTimer = null;

    function finishStartupNotice(message, color) {
        if (!startupNoticePending) return false;
        if (startupNoticeTimer) clearTimeout(startupNoticeTimer);
        startupNoticeTimer = null;
        startupNoticePending = false;
        notice(message, color);
        return true;
    }

    function beginStartupNotice() {
        startupNoticePending = true;
        if (startupNoticeTimer) clearTimeout(startupNoticeTimer);
        startupNoticeTimer = setTimeout(function () {
            startupNoticeTimer = null;
            if (!startupNoticePending || state !== true || document.hidden) return;
            if (finishStartupNotice('TorrServer запущен!', '#2e7d32') && rutorNotice === null) {
                rutorNotice = 'preparing';
            }
        }, 1800);
    }

    function resetRutorStatus() {
        rutorEpoch++;
        rutorBusy = false;
        if (startupNoticeTimer) clearTimeout(startupNoticeTimer);
        startupNoticeTimer = null;
        startupNoticePending = false;
        rutorNotice = null;
        rutorFailed = false;
    }

    function checkRutor() {
        if (rutorBusy || document.hidden || !identified || state !== true) return;
        rutorBusy = true;
        var epoch = rutorEpoch;
        request(SERVER, '/rutor/status', function (result, body) {
            if (epoch !== rutorEpoch) return;
            rutorBusy = false;
            if (result !== 'complite' || !identified || state !== true || document.hidden) {
                if (state === true && !document.hidden && startupNoticePending) {
                    finishStartupNotice('TorrServer запущен!', '#2e7d32');
                    if (rutorNotice === null) rutorNotice = 'preparing';
                }
                return;
            }
            var status;
            try { status = JSON.parse(body); } catch (_) {
                if (startupNoticePending) {
                    finishStartupNotice('TorrServer запущен!', '#2e7d32');
                    if (rutorNotice === null) rutorNotice = 'preparing';
                }
                return;
            }
            // Older kernels do not expose this API. Leave normal operation unchanged.
            if (!status || typeof status.ready !== 'boolean' ||
                typeof status.count !== 'number' ||
                ['disabled','loading','downloading','indexing','ready','error'].indexOf(status.phase) < 0) {
                if (startupNoticePending) {
                    finishStartupNotice('TorrServer запущен!', '#2e7d32');
                    if (rutorNotice === null) rutorNotice = 'preparing';
                }
                return;
            }
            if (status.phase === 'disabled') {
                if (startupNoticePending) finishStartupNotice('TorrServer запущен!', '#2e7d32');
                rutorNotice = null;
                rutorFailed = false;
                return;
            }
            if (status.ready) {
                if (startupNoticePending) {
                    finishStartupNotice('TorrServer запущен! Поисковая база RuTor готова!', '#2e7d32');
                } else if (rutorNotice !== 'ready') {
                    notice('Поисковая база RuTor готова!', '#2e7d32');
                }
                rutorNotice = 'ready';
                rutorFailed = false;
                return;
            }
            if (status.phase === 'error') {
                if (startupNoticePending) {
                    finishStartupNotice('TorrServer запущен, но ошибка загрузки базы RuTor. Повторная попытка...', '#b71c1c');
                } else if (!rutorFailed) {
                    notice('Ошибка загрузки базы RuTor. Повторная попытка...', '#b71c1c');
                }
                rutorFailed = true;
                rutorNotice = 'error';
            } else if (startupNoticePending) {
                finishStartupNotice('TorrServer запущен!', '#2e7d32');
                rutorNotice = 'preparing';
            } else if (rutorNotice === null || rutorNotice === 'ready') {
                notice('Выполняется подготовка поисковой базы RuTor...', '#ef6c00');
                rutorNotice = 'preparing';
            }
        });
    }

    function check() {
        if (busy || document.hidden) return;
        busy = true;
        control('/identity', function (status, body) {
            identified = status === 'complite' && compatible(body);
            if (identified) {
                known = true;
                attempted = false;
                missing = false;
                heartbeat();
            }
            request(SERVER, '/echo', function (result, echo) {
                busy = false;
                var ok = result === 'complite' && !!echo.trim() &&
                    !(echo.trim().charAt(0) === '{' && echo.indexOf('"message"') >= 0);
                if (identified && ok) {
                    if (state !== true) beginStartupNotice();
                    state = true;
                    checkRutor();
                    return;
                }
                if (state === true) resetRutorStatus();
                if (known) {
                    if (state !== false) notice('Torr Server не доступен, пробую перезапустить...', '#b71c1c');
                    state = false;
                    start();
                } else if (!attempted) {
                    attempted = true;
                    start();
                    setTimeout(check, 2500);
                } else if (!missing) {
                    missing = true;
                    notice('TSConnect не установлен или недоступен', '#b71c1c');
                }
            });
        });
    }

    function openUrl(url) {
        try {
            if (window.AndroidJS && typeof AndroidJS.openBrowser === 'function') {
                if (AndroidJS.openBrowser(url) !== false) return;
            }
        } catch (_) {}
        window.open(url, '_blank');
    }

    function openDownload() {
        openUrl(DOWNLOAD);
    }

    function openReleases() {
        openUrl(RELEASES);
    }

    function init() {
        if (window[FLAG]) return;
        window[FLAG] = true;
        var android = Lampa.Android;
        if (android && typeof android.openPlayer === 'function') {
            var original = android.openPlayer;
            android.openPlayer = function () {
                var self = this, args = arguments;
                if (!identified) return original.apply(self, args);
                control('/player/begin', function (status) {
                    playerSession = status === 'complite';
                    original.apply(self, args);
                });
            };
        }
        try {
            Lampa.SettingsApi.addComponent({
                component: 'torrserve_tsc', name: 'TSConnect',
                icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>'
            });
            Lampa.SettingsApi.addParam({
                component: 'torrserve_tsc',
                param: {name: 'tsc_info', type: 'static', default: true},
                field: {name: 'TSConnect ' + VERSION,
                    description: 'Автозапуск/остановка и контроль состояния Torr Server с обратной связью Lampa.<br><br>' +
                        '<h3>Инструкция:</h3>' +
                        '1. Установка и настройка TSConnect:<br>' +
                        '1.1 Скачиваем и устанавливаем TSConnect по ссылке ниже;<br>' +
                        '1.2 Выдаем все необходимые разрешения TSConnect;<br>' +
                        '1.3 В TSConnect ➝ Обновление сервера ➝  Жмем: УСТАНОВИТЬ / ОБНОВИТЬ СЕРВЕР;<br>' +
                        '1.4 Проверяем в Настройки ➝ Включить поиск торрентов RuTor: Да (при новой установке TSConnect 1.2.1 и выше с модифицированным ядром включено по умолчанию).<br>' +
                        '2. Подключение и настройка TorrServer в Lampa:<br>' +
                        '2.1 Настройки ➝ TorrServer ➝ Встроенный клиент: Да ⬇ Использовать ссылку: Основную ⬇ Основная ссылка: http://127.0.0.1:8090 ⬇ Дополнительная ссылка: http://127.0.0.1:17866;<br>' +
                        '2.2 Настройки ➝ Парсер ➝ Использовать парсер: Да ⬇ Тип парсера для торрентов: TorrServer ⬇ Использовать ссылку: Обе ⬇ Тип поиска: Rutor ⬇ Парсер в поиске: Да;<br>' +
                        '2.3 Перезапускаем Lampa.<br>' +
                        '<i>ПЫ.СЫЫ.: Проверяем в настройках TSConnect ➝ Автоматическая остановка: Да ⬇ Задержка остановки (сек.): 30 сек. ⬇ Останавливать при сворачивании Lampa: Да/Нет (по желанию).</i><br>'
                       }
            });
            
            Lampa.SettingsApi.addParam({
                component: 'torrserve_tsc',
                param: {name: 'tsc_download', type: 'button'},
                field: {name: '⬇ Скачать TSConnect.apk',
                    description: 'Прямая загрузка актуальной стабильной версии приложения'},
                onChange: openDownload
            });

            Lampa.SettingsApi.addParam({
                component: 'torrserve_tsc',
                param: {name: 'tsc_releases', type: 'button'},
                field: {name: '↗ Все версии TSConnect на GitHub',
                    description: 'История версий, изменения и исходные файлы проекта'},
                onChange: openReleases
            });
        } catch (_) {}
        check();
        setInterval(check, 10000);
        setInterval(heartbeat, 10000);
        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) {
                endPlayerSession();
                attempted = false;
                check();
            }
        });
        window.addEventListener('focus', function () {
            endPlayerSession();
            check();
        });
    }

    if (window.appready && window.Lampa) init();
    else if (window.Lampa && Lampa.Listener && Lampa.Listener.follow)
        Lampa.Listener.follow('app', function (e) { if (e && e.type === 'ready') init(); });
    else {
        var attempts = 0;
        var timer = setInterval(function () {
            if (window.appready && window.Lampa) { clearInterval(timer); init(); }
            else if (++attempts >= 40) clearInterval(timer);
        }, 250);
    }
})();

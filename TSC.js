(function () {
    'use strict';

    var FLAG = '__TSC_PLUGIN_V3_LOADED__';
    if (window[FLAG]) return;

    var VERSION = '0.3-lampa-watchdog';
    var BASE_URL = 'http://127.0.0.1:8090';
    var START_URI = 'torrserve://ru.yourok.torrserve/tsc/start';
    var STOP_URI = 'torrserve://ru.yourok.torrserve/tsc/stop';
    var HEARTBEAT_URI = 'torrserve://ru.yourok.torrserve/tsc/heartbeat';
    var EXIT_URI = 'torrserve://ru.yourok.torrserve/tsc/lampa_exit';
    var HEARTBEAT_INTERVAL = 10000;
    var SERVER_POLL_INTERVAL = 10000;
    var RECOVERY_COOLDOWN = 20000;
    var heartbeatTimer = null;
    var serverPollTimer = null;
    var COMPONENT = 'torrserve_tsc';
    var requestId = 740000;
    var pending = Object.create(null);
    var httpBridgeInstalled = false;
    var startupStarted = false;
    var checkInFlight = false;
    var recoveryInFlight = false;
    var lastRecoveryAttempt = 0;
    var serverState = null;

    function log() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[TSC ' + VERSION + ']');
        console.log.apply(console, args);
    }

    function notify(message) {
        log(message);
        if (window.Lampa && Lampa.Noty && typeof Lampa.Noty.show === 'function') {
            Lampa.Noty.show(message);
        }
    }

    function installHttpBridge() {
        if (httpBridgeInstalled) return true;
        if (!window.AndroidJS || typeof AndroidJS.httpReq !== 'function' ||
            typeof AndroidJS.getResp !== 'function' || !window.Lampa || !Lampa.Android ||
            typeof Lampa.Android.httpCall !== 'function') {
            return false;
        }

        var android = Lampa.Android;
        var originalHttpCall = android.httpCall;

        try {
            android.httpCall = function (id, result) {
                var key = String(id);
                var callback = pending[key];

                if (callback) {
                    delete pending[key];
                    var body = '';
                    try {
                        body = AndroidJS.getResp(key) || '';
                    } catch (error) {
                        log('getResp error:', error);
                    }
                    callback(String(result || ''), String(body));
                    return;
                }

                return originalHttpCall.apply(this, arguments);
            };

            httpBridgeInstalled = android.httpCall !== originalHttpCall;
            if (httpBridgeInstalled) log('Native HTTP callback connected');
        } catch (error) {
            log('Cannot install HTTP callback:', error);
        }

        return httpBridgeInstalled;
    }

    function request(path, callback) {
        if (!installHttpBridge()) {
            callback('error', 'AndroidJS/Lampa.Android HTTP bridge unavailable');
            return;
        }

        var id = ++requestId;
        pending[String(id)] = callback;

        try {
            AndroidJS.httpReq(JSON.stringify({
                url: BASE_URL + path,
                method: 'GET',
                timeout: 5000
            }), id);
        } catch (error) {
            delete pending[String(id)];
            callback('error', String(error && error.message || error));
        }
    }

    function check(callback, silent) {
        request('/echo', function (result, body) {
            var value = String(body || '').trim();
            var failed = result !== 'complite' || !value ||
                (value.charAt(0) === '{' && value.indexOf('"message"') >= 0);

            if (failed) {
                if (!silent) notify('TSC: TorrServe не отвечает');
                if (callback) callback(false, value || result);
                return;
            }

            if (!silent) notify('TSC: TorrServe работает — ' + value);
            if (callback) callback(true, value);
        });
    }

    function openControl(uri, callback) {
        if (!window.AndroidJS || typeof AndroidJS.openBrowser !== 'function') {
            notify('TSC: AndroidJS.openBrowser недоступен');
            if (callback) callback(false);
            return;
        }

        try {
            AndroidJS.openBrowser(uri);
            if (callback) callback(true);
        } catch (error) {
            log('Deep link error:', error);
            notify('TSC: ошибка вызова команды TorrServe');
            if (callback) callback(false);
        }
    }

    function sendHeartbeat() {
        if (!window.AndroidJS || typeof AndroidJS.openBrowser !== 'function') return;
        try {
            AndroidJS.openBrowser(HEARTBEAT_URI);
        } catch (error) {
            log('Heartbeat error:', error);
        }
    }

    function startHeartbeat() {
        if (heartbeatTimer) return;
        sendHeartbeat();
        heartbeatTimer = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL);
        log('Lampa heartbeat started');
    }

    function pollStarted(attempt, wasRecovery) {
        attempt = attempt || 1;
        check(function (online, value) {
            if (online) {
                var wasDown = serverState === false;
                serverState = true;
                recoveryInFlight = false;
                if (wasDown || wasRecovery) notify('TSC: TorrServe восстановлен — ' + value);
                else notify('TSC: сервер запущен — ' + value);
                return;
            }

            if (attempt >= 10) {
                recoveryInFlight = false;
                notify('TSC: не удалось восстановить TorrServe. Проверьте приложение и журнал TSC');
                return;
            }

            setTimeout(function () {
                pollStarted(attempt + 1, wasRecovery);
            }, 1000);
        }, true);
    }

    function recoverServer() {
        var now = Date.now();
        if (recoveryInFlight || now - lastRecoveryAttempt < RECOVERY_COOLDOWN) return;

        recoveryInFlight = true;
        lastRecoveryAttempt = now;
        notify('TSC: пытаюсь перезапустить TorrServe…');
        openControl(START_URI, function (sent) {
            if (!sent) {
                recoveryInFlight = false;
                notify('TSC: не удалось отправить команду запуска TorrServe');
                return;
            }
            setTimeout(function () { pollStarted(1, true); }, 1200);
        });
    }

    function monitorServer(initial) {
        if (checkInFlight) return;
        checkInFlight = true;

        check(function (online, value) {
            checkInFlight = false;

            if (online) {
                if (serverState === false) notify('TSC: TorrServe снова доступен — ' + value);
                else if (serverState === null && initial) notify('TSC: TorrServe работает — ' + value);
                serverState = true;
                recoveryInFlight = false;
                return;
            }

            if (serverState !== false) notify('TSC: TorrServe не отвечает');
            serverState = false;
            recoverServer();
        }, true);
    }

    function startServerMonitor() {
        if (serverPollTimer) return;
        monitorServer(true);
        serverPollTimer = setInterval(function () {
            monitorServer(false);
        }, SERVER_POLL_INTERVAL);
        log('TorrServe availability monitor started');
    }

    function start() {
        serverState = false;
        recoveryInFlight = false;
        lastRecoveryAttempt = 0;
        recoverServer();
    }

    function stop() {
        notify('TSC: отправляю команду остановки TorrServe');
        openControl(STOP_URI, function (sent) {
            if (!sent) return;
            setTimeout(function () {
                check(function (online, value) {
                    if (online) notify('TSC: сервер пока отвечает — ' + value);
                    else {
                        serverState = false;
                        notify('TSC: сервер остановлен');
                    }
                }, true);
            }, 1500);
        });
    }

    function startupCheck() {
        if (startupStarted) return;
        startupStarted = true;
        notify('TSC: проверяю TorrServe…');
        startServerMonitor();
    }

    function registerSettings() {
        if (!window.Lampa || !Lampa.SettingsApi) return;

        try {
            Lampa.SettingsApi.addComponent({
                component: COMPONENT,
                name: 'TorrServe TSC',
                icon: '<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 8h3v3H8zm5 0h3v3h-3zM8 13h3v3H8zm7 0h1v1h-1zm-2 2h2v2h-2z" fill="currentColor"/></svg>'
            });

            Lampa.SettingsApi.addParam({
                component: COMPONENT,
                param: { name: 'tsc_info', type: 'static', default: true },
                field: {
                    name: 'TSC ' + VERSION,
                    description: 'Автопроверка TorrServe каждые 10 секунд, автоматическое восстановление и heartbeat. Команды: window.TSC.check(), start(), stop().'
                }
            });
        } catch (error) {
            log('Settings registration error:', error);
        }
    }

    function init() {
        if (window[FLAG]) return;
        window[FLAG] = true;

        registerSettings();
        window.TSC = {
            version: VERSION,
            check: function () { check(null, false); },
            start: start,
            stop: stop,
            heartbeat: sendHeartbeat,
            baseUrl: BASE_URL
        };

        log('Initialized');
        startHeartbeat();
        startupCheck();

        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) monitorServer(false);
        });
        window.addEventListener('focus', function () { monitorServer(false); });
        window.addEventListener('pagehide', function () {
            try {
                if (window.AndroidJS && typeof AndroidJS.openBrowser === 'function') {
                    AndroidJS.openBrowser(EXIT_URI);
                }
            } catch (error) {
                log('Lampa exit signal error:', error);
            }
        });
    }

    if (window.appready) {
        init();
    } else if (window.Lampa && Lampa.Listener && Lampa.Listener.follow) {
        Lampa.Listener.follow('app', function (event) {
            if (event && event.type === 'ready') init();
        });
    } else {
        var attempts = 0;
        var wait = setInterval(function () {
            attempts++;
            if (window.appready && window.Lampa) {
                clearInterval(wait);
                init();
            } else if (attempts >= 40) {
                clearInterval(wait);
                log('Lampa API not detected');
            }
        }, 250);
    }
})();

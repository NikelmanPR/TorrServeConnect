(function () {
    'use strict';

    var FLAG = '__TSC_PLUGIN_V9_LOADED__';
    if (window[FLAG]) return;

    var VERSION = '0.7.3-status-change-only';
    var BASE_URL = 'http://127.0.0.1:8090';
    var START_URI = 'torrserve://ru.yourok.torrserve/tsc/start';
    var STOP_URI = 'torrserve://ru.yourok.torrserve/tsc/stop';
    var HEARTBEAT_URI = 'torrserve://ru.yourok.torrserve/tsc/heartbeat';

    var HEARTBEAT_INTERVAL = 10000;
    var SERVER_POLL_INTERVAL = 10000;
    var COMPONENT = 'torrserve_tsc';

    var requestId = 770000;
    var pending = Object.create(null);

    var httpBridgeInstalled = false;
    var startupStarted = false;
    var checkInFlight = false;

    var heartbeatTimer = null;
    var serverPollTimer = null;

    // null  — состояние ещё неизвестно
    // false — сервер недоступен
    // true  — сервер доступен
    var serverState = null;

    var STARTED_MESSAGE = 'TorrServer запущен!';
    var UNAVAILABLE_MESSAGE =
        'TorrServer не доступен, выполняю повторный запуск...';

    function log() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[TSC ' + VERSION + ']');
        console.log.apply(console, args);
    }

    function showMessage(message, backgroundColor) {
        if (
            !window.Lampa ||
            !Lampa.Noty ||
            typeof Lampa.Noty.show !== 'function'
        ) {
            return;
        }

        try {
            Lampa.Noty.show(message);

            var notices = document.querySelectorAll('.noty');

            if (notices && notices.length) {
                var notice = notices[notices.length - 1];

                notice.style.setProperty(
                    'background-color',
                    backgroundColor,
                    'important'
                );

                notice.style.setProperty(
                    'color',
                    '#ffffff',
                    'important'
                );
            }
        } catch (error) {
            log('Notification error:', error);
        }
    }

    function installHttpBridge() {
        if (httpBridgeInstalled) return true;

        if (
            !window.AndroidJS ||
            typeof AndroidJS.httpReq !== 'function' ||
            typeof AndroidJS.getResp !== 'function' ||
            !window.Lampa ||
            !Lampa.Android ||
            typeof Lampa.Android.httpCall !== 'function'
        ) {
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

                    callback(
                        String(result || ''),
                        String(body)
                    );

                    return;
                }

                return originalHttpCall.apply(this, arguments);
            };

            httpBridgeInstalled =
                android.httpCall !== originalHttpCall;

            if (httpBridgeInstalled) {
                log('Native HTTP callback connected');
            }
        } catch (error) {
            log('Cannot install HTTP callback:', error);
        }

        return httpBridgeInstalled;
    }

    function request(path, callback) {
        if (!installHttpBridge()) {
            callback(
                'error',
                'AndroidJS/Lampa.Android HTTP bridge unavailable'
            );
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

            callback(
                'error',
                String(error && error.message || error)
            );
        }
    }

    function isEchoSuccess(result, body) {
        var value = String(body || '').trim();

        if (result !== 'complite' || !value) {
            return false;
        }

        if (
            value.charAt(0) === '{' &&
            value.indexOf('"message"') >= 0
        ) {
            return false;
        }

        return true;
    }

    function openControl(uri) {
        if (
            !window.AndroidJS ||
            typeof AndroidJS.openBrowser !== 'function'
        ) {
            log('AndroidJS.openBrowser is unavailable');
            return false;
        }

        try {
            AndroidJS.openBrowser(uri);
            return true;
        } catch (error) {
            log('Control deep link error:', error);
            return false;
        }
    }

    function sendHeartbeat() {
        openControl(HEARTBEAT_URI);
    }

    // Единственная функция изменения состояния сервера.
    // Уведомление показывается только при реальном переходе состояния.
    function setServerState(newState) {
        if (serverState === newState) {
            return;
        }

        var previousState = serverState;

        serverState = newState;

        if (newState === true) {
            log('TorrServer connection established');

            showMessage(
                STARTED_MESSAGE,
                '#2e7d32'
            );

            return;
        }

        if (newState === false && previousState === true) {
            log('TorrServer connection lost');

            showMessage(
                UNAVAILABLE_MESSAGE,
                '#b71c1c'
            );
        }
    }

    function checkAndRecover() {
        if (checkInFlight) return;

        checkInFlight = true;

        request('/echo', function (result, body) {
            checkInFlight = false;

            if (isEchoSuccess(result, body)) {
                setServerState(true);
                return;
            }

            setServerState(false);

            // Команду запуска повторяем при каждой неудачной проверке,
            // но уведомление повторно не показываем.
            log('TorrServer unavailable; requesting start');

            openControl(START_URI);
        });
    }

    function startHeartbeat() {
        if (heartbeatTimer) return;

        sendHeartbeat();

        heartbeatTimer = setInterval(
            sendHeartbeat,
            HEARTBEAT_INTERVAL
        );

        log('Lampa heartbeat started; interval=10s');
    }

    function startServerMonitor() {
        if (serverPollTimer) return;

        checkAndRecover();

        serverPollTimer = setInterval(
            checkAndRecover,
            SERVER_POLL_INTERVAL
        );

        log('TorrServer monitor started; interval=10s');
    }

    function startupCheck() {
        if (startupStarted) return;

        startupStarted = true;

        startHeartbeat();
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
                param: {
                    name: 'tsc_info',
                    type: 'static',
                    default: true
                },
                field: {
                    name: 'TSC ' + VERSION,
                    description:
                        'Контроль состояния TorrServer. ' +
                        'Уведомления выводятся только при изменении ' +
                        'состояния соединения.'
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
            check: checkAndRecover,

            start: function () {
                openControl(START_URI);
            },

            stop: function () {
                openControl(STOP_URI);
            },

            heartbeat: sendHeartbeat,

            getState: function () {
                return serverState;
            },

            baseUrl: BASE_URL
        };

        log('Initialized');

        startupCheck();

        document.addEventListener(
            'visibilitychange',
            function () {
                if (!document.hidden) {
                    checkAndRecover();
                }
            }
        );

        window.addEventListener(
            'focus',
            checkAndRecover
        );
    }

    if (window.appready) {
        init();
    } else if (
        window.Lampa &&
        Lampa.Listener &&
        Lampa.Listener.follow
    ) {
        Lampa.Listener.follow('app', function (event) {
            if (event && event.type === 'ready') {
                init();
            }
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

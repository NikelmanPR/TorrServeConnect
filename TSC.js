(function () {
    'use strict';

    var FLAG = '__TSC_PLUGIN_V10_LOADED__';
    if (window[FLAG]) return;

    var VERSION = '1.0.1';
    var BASE_URL = 'http://127.0.0.1:8090';
    var START_URI = 'torrserve://ru.yourok.torrserve/tsc/start';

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

    var serverState = null;

    var STARTED_MESSAGE = 'TorrServer запущен!';
    var UNAVAILABLE_MESSAGE =
        'TorrServer не доступен, выполняю повторный запуск...';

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

        } catch (error) {
        }

        return httpBridgeInstalled;
    }

    function request(path, callback, base) {
        if (!installHttpBridge()) {
            callback(
                'error',
                'AndroidJS/Lampa.Android HTTP bridge unavailable'
            );
            return;
        }

        var id = ++requestId;

        var timer = setTimeout(function () {
            if (pending[String(id)]) {
                delete pending[String(id)];
                callback('error', '');
            }
        }, 6500);

        pending[String(id)] = function (result, body) {
            clearTimeout(timer);
            callback(result, body);
        };

        try {
            AndroidJS.httpReq(JSON.stringify({
                url: (base || BASE_URL) + path,
                method: 'GET',
                timeout: 5000
            }), id);
        } catch (error) {
            delete pending[String(id)];
            clearTimeout(timer);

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
            return false;
        }

        try {
            AndroidJS.openBrowser(uri);
            return true;
        } catch (error) {
            return false;
        }
    }

    var CONTROL = 'http://127.0.0.1:17866';
    var identified = false;
    var bootAttempted = false;
    var missing = false;

    function control(path, callback) {
        request(path, callback || function () {}, CONTROL);
    }

    function sendHeartbeat() {
        if (!document.hidden && identified) {
            control('/heartbeat');
        }
    }

    function setServerState(next) {
        if (serverState === next) return;

        var previous = serverState;
        serverState = next;

        if (next === true) {
            showMessage(STARTED_MESSAGE, '#2e7d32');
        } else if (previous === true) {
            showMessage(UNAVAILABLE_MESSAGE, '#b71c1c');
        }
    }

    function checkAndRecover() {
        if (checkInFlight || document.hidden) return;

        checkInFlight = true;

        control('/identity', function (result, body) {
            if (
                result !== 'complite' ||
                body.trim() !== 'TSConnect/1.0.1'
            ) {
                identified = false;
                checkInFlight = false;

                if (!bootAttempted) {
                    bootAttempted = true;
                    openControl(START_URI);
                    setTimeout(checkAndRecover, 2500);
                } else if (!missing) {
                    missing = true;

                    if (serverState === true) {
                        setServerState(false);
                    }

                    showMessage(
                        'TSConnect не установлен',
                        '#b71c1c'
                    );
                }

                return;
            }

            identified = true;
            missing = false;
            bootAttempted = false;

            sendHeartbeat();

            request('/echo', function (status, echo) {
                checkInFlight = false;

                if (isEchoSuccess(status, echo)) {
                    setServerState(true);
                } else {
                    setServerState(false);
                    openControl(START_URI);
                }
            });
        });
    }

    function installPlayerHook() {
        // Реальный метод запуска плеера в Lampa 1.13.7-RuStore.
        var bridge = window.AndroidJS;

        if (
            !bridge ||
            typeof bridge.openPlayer !== 'function'
        ) {
            return false;
        }

        if (bridge.__tscPlayerHookInstalled) {
            return true;
        }

        var original = bridge.openPlayer;

        try {
            bridge.openPlayer = function () {
                // Сообщаем TSConnect о запуске плеера.
                // Не ждём HTTP-ответа, чтобы не задерживать воспроизведение.
                if (identified) {
                    control('/player/begin');
                }

                return original.apply(this, arguments);
            };

            bridge.__tscPlayerHookInstalled =
                bridge.openPlayer !== original;

            return bridge.__tscPlayerHookInstalled;

        } catch (error) {
            return false;
        }
    }

    function startHeartbeat() {
        if (heartbeatTimer) return;

        sendHeartbeat();

        heartbeatTimer = setInterval(
            sendHeartbeat,
            HEARTBEAT_INTERVAL
        );
    }

    function startServerMonitor() {
        if (serverPollTimer) return;

        checkAndRecover();

        serverPollTimer = setInterval(
            checkAndRecover,
            SERVER_POLL_INTERVAL
        );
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
                name: 'TorrServe Connect',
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
                    name: 'TorrServe Connect ver ' + VERSION,
                    description:
                        'Автозапуск/остановка и контроль состояния TorrServer.'
                }
            });

        } catch (error) {
        }
    }

    function init() {
        if (window[FLAG]) return;

        window[FLAG] = true;

        registerSettings();

        installPlayerHook();

        var playerHookAttempts = 0;

        var playerHookTimer = setInterval(function () {
            playerHookAttempts++;

            if (
                installPlayerHook() ||
                playerHookAttempts >= 40
            ) {
                clearInterval(playerHookTimer);
            }
        }, 250);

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
            }
        }, 250);
    }
})();

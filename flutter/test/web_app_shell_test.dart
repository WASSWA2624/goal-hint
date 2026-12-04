import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:goal_hint/app.dart';
import 'package:goal_hint/config/app_config.dart';
import 'package:goal_hint/web/startup_loading.dart';
import 'package:goal_hint/web/web_view_pull_to_refresh.dart';
import 'package:goal_hint/web/native_recovery_view.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'support/fake_web_view.dart';

void main() {
  final configuration = AppConfig.resolve(isDebugBuild: true, isAndroid: false);

  for (final brightness in Brightness.values) {
    testWidgets(
      'Linux loads the production origin in its embedded browser in $brightness mode',
      (tester) async {
        tester.binding.platformDispatcher.platformBrightnessTestValue =
            brightness;
        addTearDown(
          tester.binding.platformDispatcher.clearPlatformBrightnessTestValue,
        );
        final messenger = tester.binding.defaultBinaryMessenger;
        PackageInfo.setMockInitialValues(
          appName: 'Goal Hint',
          packageName: 'goal_hint',
          version: '1.0.0',
          buildNumber: '8',
          buildSignature: '',
        );
        const browser = MethodChannel('com.goalhint.goal_hint/linux_web_view');
        final calls = <MethodCall>[];
        messenger.setMockMethodCallHandler(browser, (call) async {
          calls.add(call);
          return null;
        });
        addTearDown(() => messenger.setMockMethodCallHandler(browser, null));

        await tester.pumpWidget(
          GoalHintApp(
            configuration: AppConfig.resolve(
              isDebugBuild: false,
              isAndroid: false,
            ),
          ),
        );
        await tester.pump();
        await tester.pump();
        expect(calls.map((call) => call.method), ['initialize', 'load']);
        expect(calls.first.arguments, contains('GoalHintNative/linux/'));
        expect(calls.last.arguments, 'https://goalhint.com');
        expect(find.byType(StartupLoading), findsOneWidget);

        await messenger.handlePlatformMessage(
          browser.name,
          browser.codec.encodeMethodCall(
            const MethodCall('state', {
              'hasDocument': true,
              'loading': false,
              'canGoBack': false,
            }),
          ),
          (_) {},
        );
        await tester.pumpAndSettle();
        expect(find.byType(StartupLoading), findsNothing);
        expect(find.byType(NativeRecoveryView), findsNothing);
      },
      variant: const TargetPlatformVariant({TargetPlatform.linux}),
    );
  }

  testWidgets(
    'messaging drafts use the launcher and a missing app keeps the page visible',
    (tester) async {
      const browser = MethodChannel('com.goalhint.goal_hint/linux_web_view');
      const launcher = MethodChannel('plugins.flutter.io/url_launcher');
      const sms = 'sms:+256700000000?&body=Recovery%20draft';
      const whatsapp =
          'whatsapp://send?phone=256700000000&text=Recovery%20draft';
      final messenger = tester.binding.defaultBinaryMessenger;
      final attemptedUrls = <String>[];
      PackageInfo.setMockInitialValues(
        appName: 'Goal Hint',
        packageName: 'goal_hint',
        version: '1.0.0',
        buildNumber: '8',
        buildSignature: '',
      );
      messenger.setMockMethodCallHandler(browser, (_) async => null);
      messenger.setMockMethodCallHandler(launcher, (call) async {
        expect(call.method, 'launch');
        final url = call.arguments['url'] as String;
        attemptedUrls.add(url);
        return url == sms;
      });
      addTearDown(() {
        messenger.setMockMethodCallHandler(browser, null);
        messenger.setMockMethodCallHandler(launcher, null);
      });

      await tester.pumpWidget(GoalHintApp(configuration: configuration));
      await tester.pump();
      await messenger.handlePlatformMessage(
        browser.name,
        browser.codec.encodeMethodCall(
          const MethodCall('state', {'hasDocument': true, 'loading': false}),
        ),
        (_) {},
      );
      await tester.pumpAndSettle();
      final unavailable = find.text('Unable to open this link on this device.');
      for (final draft in [sms, whatsapp]) {
        await messenger.handlePlatformMessage(
          browser.name,
          browser.codec.encodeMethodCall(
            MethodCall('navigation', {'address': draft, 'userGesture': true}),
          ),
          (reply) => expect(browser.codec.decodeEnvelope(reply!), isFalse),
        );
        await tester.pumpAndSettle();
        expect(unavailable, draft == sms ? findsNothing : findsOneWidget);
      }

      expect(attemptedUrls, [sms, whatsapp]);
      expect(find.byType(StartupLoading), findsNothing);
      expect(find.byType(NativeRecoveryView), findsNothing);
    },
    variant: const TargetPlatformVariant({TargetPlatform.linux}),
  );

  testWidgets(
    'a supported top pull reloads the existing browser without replacing it',
    (tester) async {
      final browser = FakeWebViewAdapter()..supportsPullToRefresh = true;
      await tester.pumpWidget(
        GoalHintApp(configuration: configuration, webViewAdapter: browser),
      );
      await tester.pumpAndSettle();
      await tester.drag(
        find.byType(WebViewPullToRefresh),
        const Offset(0, 160),
      );
      await tester.pumpAndSettle();
      expect(browser.reloads, 1);
      expect(browser.disposed, isFalse);
      expect(find.text('Embedded web application'), findsOneWidget);
    },
  );

  testWidgets('a web-owned pull leaves the native gesture idle', (
    tester,
  ) async {
    final browser = FakeWebViewAdapter()
      ..supportsPullToRefresh = true
      ..webHandlesPullToRefresh = true
      ..usesLegacyMatchesRefresh = true;
    await tester.pumpWidget(
      GoalHintApp(configuration: configuration, webViewAdapter: browser),
    );
    await tester.pumpAndSettle();

    final view = find.byType(WebViewPullToRefresh);
    final touch = await tester.startGesture(tester.getCenter(view));
    await touch.moveBy(const Offset(0, 150));
    await tester.pump();
    expect(find.byType(RefreshProgressIndicator), findsNothing);
    await touch.up();
    await tester.pumpAndSettle();

    expect(browser.inPageRefreshes, 0);
    expect(browser.reloads, 0);
    expect(find.byType(LinearProgressIndicator), findsNothing);
    expect(find.text('Embedded web application'), findsOneWidget);
  });

  for (final brightness in Brightness.values) {
    testWidgets('a Matches pull delegates silently in $brightness mode', (
      tester,
    ) async {
      tester.binding.platformDispatcher.platformBrightnessTestValue =
          brightness;
      addTearDown(
        tester.binding.platformDispatcher.clearPlatformBrightnessTestValue,
      );
      final browser = FakeWebViewAdapter()
        ..supportsPullToRefresh = true
        ..usesLegacyMatchesRefresh = true;
      await tester.pumpWidget(
        GoalHintApp(configuration: configuration, webViewAdapter: browser),
      );
      await tester.pumpAndSettle();
      final view = find.byType(WebViewPullToRefresh);
      final touch = await tester.startGesture(tester.getCenter(view));
      await touch.moveBy(const Offset(0, 150));
      await tester.pump();
      expect(browser.inPageRefreshes, 0);
      expect(find.byType(RefreshProgressIndicator), findsNothing);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      await touch.up();
      await tester.pumpAndSettle();
      expect(browser.inPageRefreshes, 1);
      expect(browser.reloads, 0);
      expect(find.byType(RefreshProgressIndicator), findsNothing);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      expect(find.text('Embedded web application'), findsOneWidget);
      expect(browser.disposed, isFalse);

      // The legacy document path owns both indicators. Verify its phases
      // alongside the silent Matches transport using the same mounted host.
      browser.usesLegacyMatchesRefresh = false;
      browser.reloadCompletion = Completer<void>();
      browser.finishDocument();
      await tester.pump();
      final documentPull = await tester.startGesture(tester.getCenter(view));
      await documentPull.moveBy(const Offset(0, 150));
      await tester.pump();
      expect(find.byType(RefreshProgressIndicator), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      await documentPull.up();
      await tester.pump();
      expect(browser.reloads, 1);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      browser.reloadCompletion!.complete();
      await tester.pumpAndSettle();
      expect(find.byType(RefreshProgressIndicator), findsNothing);
      expect(find.byType(LinearProgressIndicator), findsNothing);
    });
  }

  testWidgets('white branded loading stays until the first document is ready', (
    tester,
  ) async {
    final browser = FakeWebViewAdapter()
      ..hasDocument = false
      ..loading = true;
    await tester.pumpWidget(
      GoalHintApp(configuration: configuration, webViewAdapter: browser),
    );
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.byType(StartupLoading), findsOneWidget);
    expect(find.text('Goal Hint'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(
      tester
          .widget<ColoredBox>(
            find
                .descendant(
                  of: find.byType(StartupLoading),
                  matching: find.byType(ColoredBox),
                )
                .first,
          )
          .color,
      Colors.white,
    );
    browser.finishDocument();
    await tester.pumpAndSettle();
    expect(find.byType(StartupLoading), findsNothing);
    expect(find.text('Embedded web application'), findsOneWidget);
    expect(browser.disposed, isFalse);
  });

  testWidgets('loading supports enlarged text and reduced motion', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 240);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(
            disableAnimations: true,
            textScaler: TextScaler.linear(2),
          ),
          child: Scaffold(body: StartupLoading()),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Goal Hint'), findsOneWidget);
    expect(find.text('Loading…'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('load failures offer retry without replacing the browser', (
    tester,
  ) async {
    final browser = FakeWebViewAdapter()
      ..error = 'Check your connection and try again.';
    await tester.pumpWidget(
      GoalHintApp(configuration: configuration, webViewAdapter: browser),
    );
    await tester.pumpAndSettle();
    expect(find.text('Connection interrupted'), findsOneWidget);
    expect(find.text('Embedded web application'), findsNothing);
    expect(
      find.text('Embedded web application', skipOffstage: false),
      findsOneWidget,
    );
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(browser.reloads, 1);
    expect(browser.disposed, isFalse);
    expect(find.byType(NativeRecoveryView), findsNothing);
  });

  testWidgets(
    'failed documents remain hidden throughout retry and repeated failures',
    (tester) async {
      final browser = _RecoveringBrowser()
        ..error =
            'http://192.168.1.148:3000/private?token=secret net::ERR_CONNECTION_ABORTED';
      await tester.pumpWidget(
        GoalHintApp(configuration: configuration, webViewAdapter: browser),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('192.168.'), findsNothing);
      expect(find.textContaining('ERR_CONNECTION'), findsNothing);
      expect(find.textContaining('secret'), findsNothing);
      await tester.tap(find.text('Try again'));
      await tester.pump();
      expect(find.text('Reconnecting…'), findsOneWidget);
      expect(find.text('Embedded web application'), findsNothing);
      final button = tester.widget<FilledButton>(find.byType(FilledButton));
      expect(button.onPressed, isNull);
      expect(browser.reloads, 1);
      browser.error = 'Still unreachable';
      browser.loading = false;
      browser.publish();
      await tester.pumpAndSettle();
      expect(find.text('Try again'), findsOneWidget);
      expect(find.byType(NativeRecoveryView), findsOneWidget);
      await tester.tap(find.text('Try again'));
      await tester.pump();
      browser.finishDocument();
      await tester.pumpAndSettle();
      expect(find.byType(NativeRecoveryView), findsNothing);
      expect(find.text('Embedded web application'), findsOneWidget);
      expect(browser.reloads, 2);
      expect(browser.disposed, isFalse);
      expect(browser.loadedUri, configuration.origin);
    },
  );

  testWidgets('native back uses browser history before leaving the shell', (
    tester,
  ) async {
    final browser = FakeWebViewAdapter()..canGoBack = true;
    await tester.pumpWidget(
      GoalHintApp(configuration: configuration, webViewAdapter: browser),
    );
    await tester.pumpAndSettle();
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(browser.backs, 1);
    expect(find.text('Embedded web application'), findsOneWidget);
  });

  testWidgets(
    'hidden and paused coalesce and resume follows pending suspension',
    (tester) async {
      final browser = _DelayedLifecycleBrowser();
      await tester.pumpWidget(
        GoalHintApp(configuration: configuration, webViewAdapter: browser),
      );
      await tester.pumpAndSettle();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(browser.suspends, 1);
      expect(browser.resumes, 0);
      browser.suspension.complete();
      await tester.pump();
      expect(browser.resumes, 1);
      expect(browser.reloads, 0);
    },
  );

  testWidgets(
    'hidden startup reaches the initialized browser and disposed work is skipped',
    (tester) async {
      final browser = _DelayedLifecycleBrowser(delayInitialization: true);
      await tester.pumpWidget(
        GoalHintApp(configuration: configuration, webViewAdapter: browser),
      );
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      expect(browser.suspends, 0);
      browser.initialization.complete();
      await tester.pump();
      expect(browser.suspends, 1);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpWidget(const SizedBox.shrink());
      browser.suspension.complete();
      await tester.pump();
      expect(browser.resumes, 0);
      expect(browser.disposed, isTrue);
    },
  );

  testWidgets(
    'resume preserves form and browser state, disposal releases adapter',
    (tester) async {
      final browser = FakeWebViewAdapter();
      await tester.pumpWidget(
        GoalHintApp(configuration: configuration, webViewAdapter: browser),
      );
      await tester.pumpAndSettle();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(browser.resumes, 1);
      expect(browser.suspends, 1);
      expect(browser.reloads, 0);
      await tester.pumpWidget(const SizedBox.shrink());
      expect(browser.disposed, isTrue);
    },
  );
}

class _RecoveringBrowser extends FakeWebViewAdapter {
  void publish() => notifyListeners();

  @override
  Future<void> reload() async {
    reloads++;
    error = null;
    loading = true;
    hasDocument = false;
    notifyListeners();
  }
}

class _DelayedLifecycleBrowser extends FakeWebViewAdapter {
  _DelayedLifecycleBrowser({this.delayInitialization = false});

  final bool delayInitialization;
  final initialization = Completer<void>();
  final suspension = Completer<void>();

  @override
  Future<void> initialize() async {
    if (delayInitialization) await initialization.future;
  }

  @override
  Future<void> suspend() async {
    suspends++;
    await suspension.future;
  }
}

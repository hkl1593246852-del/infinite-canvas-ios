#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <objc/message.h>
#import <objc/runtime.h>
#import <WebKit/WebKit.h>
#import <stdlib.h>
#import <dlfcn.h>

static BOOL gPresenting = NO;
static void (*gOriginalOpenURL3)(id, SEL, NSURL *, NSDictionary *, void (^)(BOOL));
static BOOL (*gOriginalOpenURL)(id, SEL, NSURL *);

static NSString *PercentEncode(NSString *value) {
    NSData *data = [value dataUsingEncoding:NSUTF8StringEncoding];
    const unsigned char *bytes = data.bytes;
    NSMutableString *out = [NSMutableString stringWithCapacity:data.length * 3];
    for (NSUInteger i = 0; i < data.length; i++) {
        unsigned char c = bytes[i];
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
            c == '-' || c == '.' || c == '_' || c == '~') {
            [out appendFormat:@"%c", c];
        } else {
            [out appendFormat:@"%%%02X", c];
        }
    }
    return out;
}

static BOOL IsDoubaoDomain(NSString *domain) {
    if (!domain.length) return NO;
    NSString *lower = domain.lowercaseString;
    return [lower isEqualToString:@"doubao.com"] || [lower hasSuffix:@".doubao.com"];
}

static NSDictionary<NSString *, NSString *> *CookieMap(NSArray<NSHTTPCookie *> *cookies) {
    NSMutableDictionary<NSString *, NSString *> *byName = [NSMutableDictionary dictionary];
    for (NSHTTPCookie *cookie in cookies) {
        if (!IsDoubaoDomain(cookie.domain)) continue;
        if (!cookie.name.length || !cookie.value.length) continue;
        byName[cookie.name] = cookie.value;
    }
    return byName;
}

static NSString *CookieHeaderFrom(NSDictionary<NSString *, NSString *> *byName) {
    NSArray<NSString *> *names = [byName.allKeys sortedArrayUsingSelector:@selector(compare:)];
    NSMutableArray<NSString *> *parts = [NSMutableArray arrayWithCapacity:names.count];
    for (NSString *name in names) {
        [parts addObject:[NSString stringWithFormat:@"%@=%@", name, byName[name]]];
    }
    return [parts componentsJoinedByString:@"; "];
}

static UIViewController *TopViewController(void) {
    UIWindow *key = nil;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (scene.activationState != UISceneActivationStateForegroundActive) continue;
        if (![scene isKindOfClass:UIWindowScene.class]) continue;
        for (UIWindow *window in ((UIWindowScene *)scene).windows) {
            if (window.isKeyWindow) {
                key = window;
                break;
            }
        }
        if (key) break;
    }
    UIViewController *vc = key.rootViewController;
    while (vc.presentedViewController) vc = vc.presentedViewController;
    return vc;
}

static id gFlowAccountManager = nil;
static BOOL gFlowSDKReady = NO;

// The account configuration asks these blocks for the host app's parameters
// while FlowAccountConfigManager is constructed. Install them before the
// official FlowAccount setup chain runs.
static void InstallAccountConfigurationHandlers(void) {
    Class accountClass = NSClassFromString(@"TTAccount");
    SEL confSel = NSSelectorFromString(@"accountConf");
    if (!accountClass || ![accountClass respondsToSelector:confSel]) return;
    id conf = ((id (*)(id, SEL))objc_msgSend)(accountClass, confSel);
    if (!conf) return;
    NSDictionary *(^appHandler)(void) = ^NSDictionary *(void) {
        return @{
            @"aid": @"482431",
            @"device_id": @"1650790209460824",
            @"install_id": @"1650790209464920",
        };
    };
    NSDictionary *(^networkHandler)(void) = ^NSDictionary *(void) {
        return @{
            @"ac": @"WIFI",
            @"aid": @"482431",
            @"app_language": @"zh",
            @"app_name": @"nova_ai",
            @"app_version": @"16.2.0",
            @"app_version_in_dbact_sdk": @"16.2.0.41",
            @"build_number": @"16020041",
            @"channel": @"App Store",
            @"device_brand": @"iPhone",
            @"device_id": @"1650790209460824",
            @"device_platform": @"iphone",
            @"device_type": @"iPhone14,3",
            @"disable_dynamic_renewal": @"0",
            @"doubao_account_sdk_version": @"0.0.2",
            @"doubao_device_brand": @"iPhone",
            @"doubao_device_platform": @"iphone",
            @"doubao_device_type": @"iPhone14,3",
            @"doubao_os_version": @"27.0.1",
            @"doubao_update_version_code": @"16020041",
            @"dora_status": @"0",
            @"enterprise_mode": @"0",
            @"flow_app_variant": @"doubao",
            @"flow_build_branch": @"release/261207",
            @"flow_build_job_id": @"1012012015",
            @"flow_git_commit_id": @"b8a278543280955fb12b773765c3452181eb9171",
            @"flow_process_id": [NSString stringWithFormat:@"%d", NSProcessInfo.processInfo.processIdentifier],
            @"flow_process_name": @"Grace",
            @"iid": @"1650790209464920",
            @"install_id": @"1650790209464920",
            @"is_dora_user": @"0",
            @"is_from_ttaccountsdk": @"1",
            @"is_new_user": @"0",
            @"language": @"zh",
            @"mcc_mnc": @"6553565535",
            @"multi_login": @"1",
            @"openudid": @"",
            @"os_type": @"5",
            @"os_version": @"27.0.1",
            @"passport-sdk-version": @"5.19.0",
            @"passport_support_flow": @"flow_ban,verify",
            @"pkg_type": @"release_version",
            @"region": @"CN",
            @"resolution": @"1284*2778",
            @"screen_height": @"926.0",
            @"screen_width": @"428.0",
            @"sim_region": @"",
            @"system_language_detail": @"zh-CN",
            @"terminal_type": @"4",
            @"tz_name": @"Asia/Shanghai",
            @"uid": @"",
            @"update_version_code": @"16020041",
            @"use-olympus-account": @"1",
            @"use_new_token_expire_rule": @"1",
            @"user_is_login": @"0",
            @"version_code": @"16.2.0",
            @"version_name": @"16.2.0",
        };
    };
    SEL appSel = NSSelectorFromString(@"setAppRequiredParamsHandler:");
    SEL netSel = NSSelectorFromString(@"setNetworkParamsHandler:");
    if ([conf respondsToSelector:appSel]) {
        ((void (*)(id, SEL, id))objc_msgSend)(conf, appSel, [appHandler copy]);
    }
    if ([conf respondsToSelector:netSel]) {
        ((void (*)(id, SEL, id))objc_msgSend)(conf, netSel, [networkHandler copy]);
    }
}

// Swift methods keep self in x20. The official FlowAccount startup path calls
// these methods on the singleton TTAccountManager before the UI is shown.
__attribute__((naked)) static void GraceCallSwiftSelf(void *value, void *function) {
    __asm__ volatile(
        "stp x29, x30, [sp, #-16]!\n"
        "stp x20, x21, [sp, #-16]!\n"
        "mov x29, sp\n"
        "mov x20, x0\n"
        "mov x21, x1\n"
        "mov x1, #0\n"
        "mov x8, x21\n"
        "blr x8\n"
        "ldp x20, x21, [sp], #16\n"
        "ldp x29, x30, [sp], #16\n"
        "ret\n");
}

static BOOL PrepareEmbeddedFlowSDK(void) {
    if (gFlowSDKReady && gFlowAccountManager) return YES;
    Class managerClass = NSClassFromString(@"_TtC11FlowAccount16TTAccountManager");
    if (!managerClass) return NO;
    Dl_info imageInfo;
    if (!dladdr((__bridge void *)managerClass, &imageInfo) || !imageInfo.dli_fbase) return NO;
    uintptr_t base = (uintptr_t)imageInfo.dli_fbase;
    InstallAccountConfigurationHandlers();
    void **slot = (void **)(base + 0x22fd6ec0);
    id manager = (__bridge id)(*slot);
    if (!manager) {
        id allocated = ((id (*)(id, SEL))objc_msgSend)(managerClass, sel_registerName("alloc"));
        manager = ((id (*)(id, SEL))objc_msgSend)(allocated, sel_registerName("init"));
        if (!manager) return NO;
        *slot = (__bridge_retained void *)manager;
    }
    gFlowAccountManager = manager;
    GraceCallSwiftSelf((__bridge void *)manager, (void *)(base + 0x3acbfc));
    GraceCallSwiftSelf((__bridge void *)manager, (void *)(base + 0x3be42c));
    gFlowSDKReady = YES;
    return YES;
}

@interface GraceLoginViewController : UIViewController
@property(nonatomic, strong) UITextField *phoneField;
@property(nonatomic, strong) UITextField *codeField;
@property(nonatomic, strong) UIButton *sendButton;
@property(nonatomic, strong) UIButton *loginButton;
@property(nonatomic, strong) UILabel *statusLabel;
@property(nonatomic, assign) BOOL sending;
@end

@implementation GraceLoginViewController

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"豆包登录";
    self.view.backgroundColor = UIColor.systemBackgroundColor;
    self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemClose target:self action:@selector(close)];

    UILabel *hint = [[UILabel alloc] init];
    hint.text = @"输入手机号，验证码由豆包原生 SDK 发送";
    hint.textColor = UIColor.secondaryLabelColor;
    hint.font = [UIFont preferredFontForTextStyle:UIFontTextStyleFootnote];
    hint.numberOfLines = 0;

    self.phoneField = [[UITextField alloc] init];
    self.phoneField.placeholder = @"手机号";
    self.phoneField.keyboardType = UIKeyboardTypePhonePad;
    self.phoneField.borderStyle = UITextBorderStyleRoundedRect;
    self.phoneField.textContentType = UITextContentTypeTelephoneNumber;

    self.codeField = [[UITextField alloc] init];
    self.codeField.placeholder = @"短信验证码";
    self.codeField.keyboardType = UIKeyboardTypeNumberPad;
    self.codeField.borderStyle = UITextBorderStyleRoundedRect;
    self.codeField.textContentType = UITextContentTypeOneTimeCode;

    self.sendButton = [UIButton buttonWithType:UIButtonTypeSystem];
    [self.sendButton setTitle:@"发送验证码" forState:UIControlStateNormal];
    [self.sendButton addTarget:self action:@selector(sendCode) forControlEvents:UIControlEventTouchUpInside];

    self.loginButton = [UIButton buttonWithType:UIButtonTypeSystem];
    [self.loginButton setTitle:@"登录" forState:UIControlStateNormal];
    [self.loginButton addTarget:self action:@selector(login) forControlEvents:UIControlEventTouchUpInside];

    self.statusLabel = [[UILabel alloc] init];
    self.statusLabel.text = @"";
    self.statusLabel.textColor = UIColor.systemRedColor;
    self.statusLabel.font = [UIFont preferredFontForTextStyle:UIFontTextStyleFootnote];
    self.statusLabel.numberOfLines = 0;

    UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[hint, self.phoneField, self.sendButton, self.codeField, self.loginButton, self.statusLabel]];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.spacing = 12;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view addSubview:stack];
    UILayoutGuide *guide = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:guide.topAnchor constant:24],
        [stack.leadingAnchor constraintEqualToAnchor:guide.leadingAnchor constant:24],
        [stack.trailingAnchor constraintEqualToAnchor:guide.trailingAnchor constant:-24],
        [self.phoneField.heightAnchor constraintEqualToConstant:44],
        [self.codeField.heightAnchor constraintEqualToConstant:44],
    ]];
    dispatch_async(dispatch_get_main_queue(), ^{
        BOOL ready = PrepareEmbeddedFlowSDK();
        NSLog(@"[GraceLoginUI] embedded FlowAccount SDK ready=%d", ready);
    });
}

- (void)close {
    [self dismissViewControllerAnimated:YES completion:nil];
}

- (void)setStatus:(NSString *)text color:(UIColor *)color {
    self.statusLabel.text = text;
    self.statusLabel.textColor = color;
}

- (void)sendCode {
    NSString *phone = [self.phoneField.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (phone.length < 6) {
        [self setStatus:@"请输入手机号" color:UIColor.systemRedColor];
        return;
    }
    if (self.sending) return;
    self.sending = YES;
    self.sendButton.enabled = NO;
    BOOL ready = PrepareEmbeddedFlowSDK();
    Class accountClass = NSClassFromString(@"TTAccount");
    if (!ready || !accountClass) {
        self.sending = NO;
        self.sendButton.enabled = YES;
        [self setStatus:@"豆包原生账号 SDK 初始化失败" color:UIColor.systemRedColor];
        return;
    }
    SEL addParams = NSSelectorFromString(@"addExtraNetworkParams:");
    if ([accountClass respondsToSelector:addParams]) {
        NSDictionary *params = @{
            @"aid": @482431,
            @"device_id": @"1650790209460824",
            @"install_id": @"1650790209464920",
        };
        ((void (*)(id, SEL, id))objc_msgSend)(accountClass, addParams, params);
    }
    Class networkClass = NSClassFromString(@"TTNetworkManagerChromium");
    if (networkClass) {
        SEL shareSel = NSSelectorFromString(@"shareInstance");
        if ([networkClass respondsToSelector:shareSel]) {
            id network = ((id (*)(id, SEL))objc_msgSend)(networkClass, shareSel);
            SEL startSel = NSSelectorFromString(@"start");
            if (network && [network respondsToSelector:startSel]) {
                ((void (*)(id, SEL))objc_msgSend)(network, startSel);
            }
        }
    }
    Class cls = NSClassFromString(@"TTAccount");
    SEL sel = NSSelectorFromString(@"sendSMSCodeWithPhoneToLogin:completion:");
    if (!cls || ![cls respondsToSelector:sel]) {
        self.sending = NO;
        self.sendButton.enabled = YES;
        [self setStatus:@"TTAccount sendSMSCode selector missing" color:UIColor.systemRedColor];
        return;
    }
    [self setStatus:@"发送中..." color:UIColor.secondaryLabelColor];
    void (^done)(id, id) = ^(id a, id b) {
        dispatch_async(dispatch_get_main_queue(), ^{
            self.sending = NO;
            self.sendButton.enabled = YES;
            if (b) {
                NSString *message = [b isKindOfClass:NSError.class] ? [b localizedDescription] : [b description];
                [self setStatus:[NSString stringWithFormat:@"发送结果：%@", message] color:UIColor.systemRedColor];
            } else {
                [self setStatus:@"验证码已请求，等待短信" color:UIColor.systemGreenColor];
            }
        });
    };
    ((id (*)(id, SEL, id, id))objc_msgSend)(cls, sel, phone, done);
}

- (void)login {
    NSString *phone = [self.phoneField.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    NSString *code = [self.codeField.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (phone.length < 6 || code.length < 4) {
        [self setStatus:@"请输入手机号和验证码" color:UIColor.systemRedColor];
        return;
    }
    Class cls = NSClassFromString(@"TTAccount");
    SEL sel = NSSelectorFromString(@"quickLoginWithPhone:SMSCode:captcha:jsonObjCompletion:");
    if (!cls || ![cls respondsToSelector:sel]) {
        [self setStatus:@"TTAccount quickLogin selector missing" color:UIColor.systemRedColor];
        return;
    }
    [self setStatus:@"登录中..." color:UIColor.secondaryLabelColor];
    void (^done)(id, id) = ^(id a, id b) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [self finishLogin];
        });
    };
    ((id (*)(id, SEL, id, id, id, id))objc_msgSend)(cls, sel, phone, code, nil, done);
}

- (void)finishLogin {
    NSArray<NSHTTPCookie *> *httpCookies = [[NSHTTPCookieStorage sharedHTTPCookieStorage] cookies];
    [[WKWebsiteDataStore defaultDataStore].httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *wkCookies) {
        NSArray<NSHTTPCookie *> *all = [httpCookies arrayByAddingObjectsFromArray:wkCookies];
        NSDictionary<NSString *, NSString *> *map = CookieMap(all);
        NSString *header = CookieHeaderFrom(map);
        NSString *session = map[@"sessionid"] ?: map[@"sessionid_ss"] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!session.length) {
                [self setStatus:@"登录完成，会话 Cookie 尚未出现" color:UIColor.systemRedColor];
                return;
            }
            NSString *urlString = [NSString stringWithFormat:@"infinitecanvas://oauth/doubao-native?cookies=%@&session=%@",
                                   PercentEncode(header), PercentEncode(session)];
            NSURL *url = [NSURL URLWithString:urlString];
            [UIApplication.sharedApplication openURL:url options:@{} completionHandler:^(BOOL success) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (success) {
                        [self dismissViewControllerAnimated:YES completion:nil];
                    } else {
                        [self setStatus:@"画布回传链接打开失败" color:UIColor.systemRedColor];
                    }
                });
            }];
        });
    }];
}

@end

static void PresentLogin(void) {
    if (gPresenting) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        UIViewController *top = TopViewController();
        if (!top || gPresenting) return;
        gPresenting = YES;
        GraceLoginViewController *vc = [GraceLoginViewController new];
        UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:vc];
        nav.modalPresentationStyle = UIModalPresentationPageSheet;
        [top presentViewController:nav animated:YES completion:^{
            gPresenting = NO;
        }];
    });
}

static void SwizzledOpenURL3(id self, SEL _cmd, NSURL *url, NSDictionary *options, void (^completion)(BOOL)) {
    if ([url.scheme.lowercaseString isEqualToString:@"doubao"]) {
        PresentLogin();
        if (completion) completion(YES);
        return;
    }
    if (gOriginalOpenURL3) gOriginalOpenURL3(self, _cmd, url, options, completion);
}

static BOOL SwizzledOpenURL(id self, SEL _cmd, NSURL *url) {
    if ([url.scheme.lowercaseString isEqualToString:@"doubao"]) {
        PresentLogin();
        return YES;
    }
    return gOriginalOpenURL ? gOriginalOpenURL(self, _cmd, url) : NO;
}

static void InstallSwizzles(void) {
    Class cls = UIApplication.class;
    Method m3 = class_getInstanceMethod(cls, @selector(openURL:options:completionHandler:));
    if (m3) {
        gOriginalOpenURL3 = (void (*)(id, SEL, NSURL *, NSDictionary *, void (^)(BOOL)))method_getImplementation(m3);
        method_setImplementation(m3, (IMP)SwizzledOpenURL3);
    }
    Method m1 = class_getInstanceMethod(cls, @selector(openURL:));
    if (m1) {
        gOriginalOpenURL = (BOOL (*)(id, SEL, NSURL *))method_getImplementation(m1);
        method_setImplementation(m1, (IMP)SwizzledOpenURL);
    }
    NSLog(@"[GraceLoginUI] swizzles installed");
    if (getenv("GRACE_AUTO_LOGIN")) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            PresentLogin();
        });
    }
}

__attribute__((constructor)) static void GraceLoginUIInit(void) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        InstallSwizzles();
    });
}

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <objc/message.h>
#import <objc/runtime.h>
#import <WebKit/WebKit.h>
#import <stdlib.h>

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
    Class accountClass = NSClassFromString(@"TTAccount");
    Class setupManagerClass = NSClassFromString(@"_TtC14FlowAccountSDK24FlowAccountConfigManager");
    Class setupClass = NSClassFromString(@"TTAccountSDKSetup");
    id accountConfig = nil;
    id setupManager = nil;
    if (accountClass) {
        SEL confSel = NSSelectorFromString(@"accountConf");
        if ([accountClass respondsToSelector:confSel]) {
            accountConfig = ((id (*)(id, SEL))objc_msgSend)(accountClass, confSel);
        }
        if (setupManagerClass) {
            id allocated = ((id (*)(id, SEL))objc_msgSend)(setupManagerClass, NSSelectorFromString(@"alloc"));
            if (allocated) {
                setupManager = ((id (*)(id, SEL))objc_msgSend)(allocated, NSSelectorFromString(@"init"));
            }
        }
        if (accountConfig && setupManager) {
            SEL setSetupConfig = NSSelectorFromString(@"setSetupConfig:");
            if ([accountConfig respondsToSelector:setSetupConfig]) {
                ((void (*)(id, SEL, id))objc_msgSend)(accountConfig, setSetupConfig, setupManager);
            }
            SEL businessSel = NSSelectorFromString(@"bussinessDomain");
            NSString *businessDomain = nil;
            if ([setupManager respondsToSelector:businessSel]) {
                businessDomain = ((id (*)(id, SEL))objc_msgSend)(setupManager, businessSel);
            }
            if (businessDomain.length) {
                SEL setDomain = NSSelectorFromString(@"setDomain:");
                if ([accountConfig respondsToSelector:setDomain]) {
                    ((void (*)(id, SEL, NSString *))objc_msgSend)(accountConfig, setDomain, businessDomain);
                }
            }
            SEL requiredParamsSel = NSSelectorFromString(@"appRequiredParams");
            NSDictionary *requiredParams = nil;
            if ([setupManager respondsToSelector:requiredParamsSel]) {
                requiredParams = ((id (*)(id, SEL))objc_msgSend)(setupManager, requiredParamsSel);
            }
            SEL configAddParams = NSSelectorFromString(@"addExtraNetworkParams:");
            if (requiredParams.count && [accountConfig respondsToSelector:configAddParams]) {
                ((void (*)(id, SEL, id))objc_msgSend)(accountConfig, configAddParams, requiredParams);
            }
        }
        if (accountConfig) {
            NSString *domain = @"api-normal.doubao.com";
            if (setupManager) {
                SEL businessSel = NSSelectorFromString(@"bussinessDomain");
                if ([setupManager respondsToSelector:businessSel]) {
                    NSString *businessDomain = ((id (*)(id, SEL))objc_msgSend)(setupManager, businessSel);
                    if (businessDomain.length) domain = businessDomain;
                }
            }
            SEL setDomain = NSSelectorFromString(@"setDomain:");
            if ([accountConfig respondsToSelector:setDomain]) {
                ((void (*)(id, SEL, NSString *))objc_msgSend)(accountConfig, setDomain, domain);
            }
            SEL setLoginPaths = NSSelectorFromString(@"setConfigLoginPaths:");
            if ([accountConfig respondsToSelector:setLoginPaths]) {
                ((void (*)(id, SEL, id))objc_msgSend)(accountConfig, setLoginPaths, @[@"/passport/auth/validate_mobile_login/"]);
            }
        }
        if (setupClass && accountConfig) {
            SEL startWithConfig = NSSelectorFromString(@"startWithConfig:");
            if ([setupClass respondsToSelector:startWithConfig]) {
                ((void (*)(id, SEL, id))objc_msgSend)(setupClass, startWithConfig, accountConfig);
            }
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

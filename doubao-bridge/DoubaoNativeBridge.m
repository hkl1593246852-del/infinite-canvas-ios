#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

static NSString *const kBridgeDefaultsKey = @"infinitecanvas.nativebridge.lastSession";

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

static NSString *CookieHeader(NSArray<NSHTTPCookie *> *cookies) {
    NSMutableDictionary<NSString *, NSString *> *byName = [NSMutableDictionary dictionary];
    for (NSHTTPCookie *cookie in cookies) {
        if (!IsDoubaoDomain(cookie.domain)) continue;
        if (!cookie.name.length || !cookie.value.length) continue;
        byName[cookie.name] = cookie.value;
    }
    NSArray<NSString *> *names = [byName.allKeys sortedArrayUsingSelector:@selector(compare:)];
    NSMutableArray<NSString *> *parts = [NSMutableArray arrayWithCapacity:names.count];
    for (NSString *name in names) {
        [parts addObject:[NSString stringWithFormat:@"%@=%@", name, byName[name]]];
    }
    return [parts componentsJoinedByString:@"; "];
}

static NSString *SessionValue(NSArray<NSHTTPCookie *> *cookies) {
    for (NSHTTPCookie *cookie in cookies) {
        if (!IsDoubaoDomain(cookie.domain)) continue;
        if ([cookie.name isEqualToString:@"sessionid"] || [cookie.name isEqualToString:@"sessionid_ss"]) {
            if (cookie.value.length) return cookie.value;
        }
    }
    return @"";
}

static NSArray<NSHTTPCookie *> *DoubaoCookiesFrom(NSArray<NSHTTPCookie *> *source) {
    NSMutableArray<NSHTTPCookie *> *out = [NSMutableArray array];
    for (NSHTTPCookie *cookie in source) {
        if (IsDoubaoDomain(cookie.domain)) [out addObject:cookie];
    }
    return out;
}

static void OpenInfiniteCanvas(NSString *cookieHeader, NSString *session) {
    if (!cookieHeader.length || !session.length) return;
    NSString *last = [[NSUserDefaults standardUserDefaults] stringForKey:kBridgeDefaultsKey];
    if (last.length && [last isEqualToString:session]) return;
    [[NSUserDefaults standardUserDefaults] setObject:session forKey:kBridgeDefaultsKey];
    [[NSUserDefaults standardUserDefaults] synchronize];

    NSString *encoded = PercentEncode(cookieHeader);
    NSString *urlString = [NSString stringWithFormat:@"infinitecanvas://oauth/doubao-native?cookies=%@&session=%@",
                           encoded, PercentEncode(session)];
    NSURL *url = [NSURL URLWithString:urlString];
    if (!url) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:nil];
    });
}

static void ScanCookies(void) {
    NSMutableArray<NSHTTPCookie *> *all = [NSMutableArray array];
    for (NSHTTPCookie *cookie in [[NSHTTPCookieStorage sharedHTTPCookieStorage] cookies]) {
        if (IsDoubaoDomain(cookie.domain)) [all addObject:cookie];
    }
    WKHTTPCookieStore *store = [WKWebsiteDataStore defaultDataStore].httpCookieStore;
    [store getAllCookies:^(NSArray<NSHTTPCookie *> *wkCookies) {
        NSMutableArray<NSHTTPCookie *> *merged = [NSMutableArray arrayWithArray:all];
        [merged addObjectsFromArray:DoubaoCookiesFrom(wkCookies)];
        NSString *header = CookieHeader(merged);
        NSString *session = SessionValue(merged);
        if (!session.length || !header.length) return;
        OpenInfiniteCanvas(header, session);
    }];
}

__attribute__((constructor)) static void DoubaoNativeBridgeInit(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidBecomeActiveNotification
                                                          object:nil
                                                           queue:[NSOperationQueue mainQueue]
                                                      usingBlock:^(__unused NSNotification *note) {
            ScanCookies();
        }];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            ScanCookies();
        });
    });
}

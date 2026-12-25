// NativeLoginApp.m — 独立原生豆包登录客户端（无豆包 App、无 Frida 注入）
// 逆向自 com.bot.doubao 16.2.0 (TicketGuard v3 / XTT)
#import <UIKit/UIKit.h>
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <CommonCrypto/CommonCrypto.h>
#import <objc/runtime.h>

@interface UIViewController (NativeLoginActions)
- (void)onSend:(UIButton *)b;
- (void)onLogin:(UIButton *)b;
@end

static NSString *const kHost = @"https://api-normal.doubao.com";
static NSString *const kTeeTag = @"com.xtlogin.tee";
static NSString *const kReeTag = @"com.xtlogin.ree";
static NSString *const kServerSn = @"533240336124694022040808462028007165443034493949";
// 服务端证书公钥（来自 ticket_guard server cert，公共材料）
static NSString *const kServerPubHex = @"0484da59433e57dcf11abee49e475e183879d1633e7085dd46bb241a2213f7e83fd9bb2f910b21cbf10a01316910876d0f240822bf02b678157fea0a86d90244e8";

static NSString *B64(NSData *d) { return [d base64EncodedStringWithOptions:0]; }
static NSData *HexToData(NSString *hex) {
    NSMutableData *d = [NSMutableData data];
    for (NSUInteger i = 0; i + 1 < hex.length; i += 2) {
        unsigned int v = 0; [[NSScanner scannerWithString:[hex substringWithRange:NSMakeRange(i, 2)]] scanHexInt:&v];
        uint8_t b = (uint8_t)v; [d appendBytes:&b length:1];
    }
    return d;
}
static NSData *SHA256(NSData *d) {
    uint8_t out[CC_SHA256_DIGEST_LENGTH]; CC_SHA256(d.bytes, (CC_LONG)d.length, out);
    return [NSData dataWithBytes:out length:sizeof(out)];
}
static NSData *HMACSHA256(NSData *key, NSData *msg) {
    uint8_t out[CC_SHA256_DIGEST_LENGTH]; size_t n = 0;
    CCHmac(kCCHmacAlgSHA256, key.bytes, key.length, msg.bytes, msg.length, out);
    n = sizeof(out); return [NSData dataWithBytes:out length:n];
}
static NSData *HKDFSHA256(NSData *ikm, NSData *salt, NSData *info, NSUInteger len) {
    uint8_t zeros[32] = {0};
    NSData *saltData = salt.length ? salt : [NSData dataWithBytes:zeros length:32];
    NSData *prk = HMACSHA256(saltData, ikm);
    NSMutableData *okm = [NSMutableData data];
    NSData *t = [NSData data];
    uint8_t counter = 1;
    while (okm.length < len) {
        NSMutableData *m = [NSMutableData dataWithData:t];
        [m appendData:info];
        uint8_t c = counter++;
        [m appendBytes:&c length:1];
        t = HMACSHA256(prk, m);
        [okm appendData:t];
    }
    return [okm subdataWithRange:NSMakeRange(0, len)];
}
static NSString *MixHex(NSString *s) {
    NSData *d = [s dataUsingEncoding:NSUTF8StringEncoding];
    NSMutableString *out = [NSMutableString string];
    const uint8_t *p = d.bytes;
    for (NSUInteger i = 0; i < d.length; i++) [out appendFormat:@"%02x", (uint8_t)(p[i] ^ 0x05)];
    return out;
}

// ---------------- ASN.1 ----------------
static NSData *DerTLV(uint8_t tag, NSData *content) {
    NSMutableData *out = [NSMutableData data];
    [out appendBytes:&tag length:1];
    NSUInteger len = content.length;
    if (len < 128) { uint8_t l = (uint8_t)len; [out appendBytes:&l length:1]; }
    else if (len < 256) { uint8_t t[2] = {0x81, (uint8_t)len}; [out appendBytes:t length:2]; }
    else { uint8_t t[3] = {0x82, (uint8_t)(len >> 8), (uint8_t)len}; [out appendBytes:t length:3]; }
    [out appendData:content];
    return out;
}
static NSData *DerInt(uint32_t v) {
    uint8_t buf[5]; int n = 0;
    if (v == 0) { buf[0] = 0; n = 1; }
    else { uint32_t x = v; uint8_t tmp[4]; int k = 0; while (x) { tmp[k++] = (uint8_t)(x & 0xff); x >>= 8; }
        if (tmp[k-1] & 0x80) buf[n++] = 0;
        for (int i = k - 1; i >= 0; i--) buf[n++] = tmp[i]; }
    return DerTLV(0x02, [NSData dataWithBytes:buf length:n]);
}
static NSData *DerSeq(NSArray<NSData *> *items) {
    NSMutableData *c = [NSMutableData data];
    for (NSData *d in items) [c appendData:d];
    return DerTLV(0x30, c);
}
static NSData *DerSet(NSArray<NSData *> *items) {
    NSMutableData *c = [NSMutableData data];
    for (NSData *d in items) [c appendData:d];
    return DerTLV(0x31, c);
}
static NSData *DerOID(const uint8_t *bytes, NSUInteger len) {
    return DerTLV(0x06, [NSData dataWithBytes:bytes length:len]);
}
static NSData *DerUTF8(NSString *s) { return DerTLV(0x0c, [s dataUsingEncoding:NSUTF8StringEncoding]); }
static NSData *DerBitString(NSData *d) {
    NSMutableData *m = [NSMutableData dataWithBytes:"\x00" length:1];
    [m appendData:d];
    return DerTLV(0x03, m);
}
static NSData *DerOctet(NSData *d) { return DerTLV(0x04, d); }

// ---------------- Engine ----------------
@interface LoginEngine : NSObject
@property (nonatomic, strong) NSMutableString *log;
@property (nonatomic, strong) UITextView *tv;
@property (nonatomic, strong) NSString *phone;
@property (nonatomic, strong) NSMutableDictionary *state; // xtt, xs, xttSign, keySign, secTs, serverTs, teePubB64, reePrivB64
@property (nonatomic, assign) SecKeyRef teeKey;
@property (nonatomic, assign) SecKeyRef reeKey;
@property (nonatomic, strong) NSData *symKey;
@property (nonatomic, strong) NSData *clientCertPem; // not used in headers (pub form used)
@property (nonatomic, assign) BOOL busy;
- (void)runInitAndSend;
- (void)runLogin:(NSString *)code;
@end

@implementation LoginEngine

- (instancetype)initWithTextView:(UITextView *)tv {
    self = [super init];
    if (self) {
        _tv = tv; _log = [NSMutableString string]; _state = [NSMutableDictionary dictionary];
        NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
        NSDictionary *saved = [ud dictionaryForKey:@"xtlogin.state"];
        if (saved) [_state addEntriesFromDictionary:saved];
        _phone = @"13410478971";
        [self appendLog:@"NativeLogin engine ready (TicketGuard v3)\n"];
    }
    return self;
}
- (void)saveState { [[NSUserDefaults standardUserDefaults] setObject:self.state forKey:@"xtlogin.state"]; }
- (void)appendLog:(NSString *)fmt, ... {
    va_list ap; va_start(ap, fmt); NSString *s = [[NSString alloc] initWithFormat:fmt arguments:ap]; va_end(ap);
    NSLog(@"%@", s);
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.log appendString:s]; self.tv.text = self.log;
        [self.tv scrollRangeToVisible:NSMakeRange(self.log.length, 0)];
    });
}

// ---- keys ----
- (SecKeyRef)loadOrCreateTeeKey:(NSError **)errp {
    NSData *tag = [kTeeTag dataUsingEncoding:NSUTF8StringEncoding];
    NSDictionary *q = @{ (id)kSecClass: (id)kSecClassKey, (id)kSecAttrKeyType: (id)kSecAttrKeyTypeECSECPrimeRandom,
                         (id)kSecAttrApplicationTag: tag, (id)kSecReturnRef: @YES, (id)kSecMatchLimit: (id)kSecMatchLimitOne };
    CFTypeRef item = NULL;
    OSStatus st = SecItemCopyMatching((__bridge CFDictionaryRef)q, &item);
    if (st == errSecSuccess && item) return (SecKeyRef)CFRetain(item);
    NSDictionary *priv = @{ (id)kSecAttrIsPermanent: @YES, (id)kSecAttrApplicationTag: tag };
    NSDictionary *attrs = @{ (id)kSecAttrKeyType: (id)kSecAttrKeyTypeECSECPrimeRandom,
                             (id)kSecAttrKeySizeInBits: @256,
                             (id)kSecAttrTokenID: (id)kSecAttrTokenIDSecureEnclave,
                             (id)kSecPrivateKeyAttrs: priv };
    CFErrorRef err = NULL;
    SecKeyRef key = SecKeyCreateRandomKey((__bridge CFDictionaryRef)attrs, &err);
    if (!key && errp) *errp = (__bridge NSError *)err;
    return key;
}
- (NSString *)pubB64Of:(SecKeyRef)key {
    SecKeyRef pub = SecKeyCopyPublicKey(key);
    if (!pub) return nil;
    CFErrorRef err = NULL;
    NSData *d = CFBridgingRelease(SecKeyCopyExternalRepresentation(pub, &err));
    CFRelease(pub);
    return d ? B64(d) : nil;
}
- (NSData *)loadOrCreateReeKey {
    NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
    NSString *b64 = [ud stringForKey:@"xtlogin.reeKey"];
    if (b64.length) {
        NSData *d = [[NSData alloc] initWithBase64EncodedString:b64 options:0];
        NSDictionary *attrs = @{ (id)kSecAttrKeyType: (id)kSecAttrKeyTypeECSECPrimeRandom,
                                 (id)kSecAttrKeyClass: (id)kSecAttrKeyClassPrivate };
        self.reeKey = SecKeyCreateWithData((__bridge CFDataRef)d, (__bridge CFDictionaryRef)attrs, NULL);
        if (self.reeKey) return d;
    }
    NSDictionary *priv = @{ (id)kSecAttrIsPermanent: @NO };
    NSDictionary *attrs = @{ (id)kSecAttrKeyType: (id)kSecAttrKeyTypeECSECPrimeRandom,
                             (id)kSecAttrKeySizeInBits: @256,
                             (id)kSecPrivateKeyAttrs: priv };
    self.reeKey = SecKeyCreateRandomKey((__bridge CFDictionaryRef)attrs, NULL);
    if (!self.reeKey) return nil;
    NSData *d = CFBridgingRelease(SecKeyCopyExternalRepresentation(self.reeKey, NULL));
    if (d) [ud setObject:B64(d) forKey:@"xtlogin.reeKey"];
    return d;
}
- (NSString *)reePubB64 {
    if (!self.reeKey) return nil;
    SecKeyRef pub = SecKeyCopyPublicKey(self.reeKey);
    NSData *d = CFBridgingRelease(SecKeyCopyExternalRepresentation(pub, NULL));
    CFRelease(pub);
    if (!d) return nil;
    if (d.length > 65) d = [d subdataWithRange:NSMakeRange(0, 65)];
    return B64(d);
}
- (void)deriveSymKeyIfNeeded {
    if (self.symKey) return;
    NSData *spub = HexToData(kServerPubHex);
    NSDictionary *attrs = @{ (id)kSecAttrKeyType: (id)kSecAttrKeyTypeECSECPrimeRandom,
                             (id)kSecAttrKeyClass: (id)kSecAttrKeyClassPublic };
    SecKeyRef serverKey = SecKeyCreateWithData((__bridge CFDataRef)spub, (__bridge CFDictionaryRef)attrs, NULL);
    if (!serverKey) { [self appendLog:@"server pub key create failed\n"]; return; }
    CFErrorRef err = NULL;
    NSData *shared = CFBridgingRelease(SecKeyCopyKeyExchangeResult(self.reeKey, kSecKeyAlgorithmECDHKeyExchangeStandard, serverKey, (__bridge CFDictionaryRef)@{}, &err));
    CFRelease(serverKey);
    if (!shared) { [self appendLog:@"ECDH failed %@\n", err]; return; }
    self.symKey = HKDFSHA256(shared, nil, [NSData data], 32);
    [self appendLog:@"sym_key=%s\n", self.symKey.bytes ? "ok" : "nil"];
}

// ---- guard ----
- (NSString *)reqSignReeForPath:(NSString *)path ts:(long long)ts xtt:(NSString *)xtt {
    [self deriveSymKeyIfNeeded];
    NSString *msg = [NSString stringWithFormat:@"ticket=%@&path=%@&timestamp=%lld", xtt ?: @"", path, ts];
    NSData *sig = HMACSHA256(self.symKey, [msg dataUsingEncoding:NSUTF8StringEncoding]);
    return B64(sig);
}
- (NSString *)clientDataJSONWithPath:(NSString *)path ts:(long long)ts xtt:(NSString *)xtt includeTee:(BOOL)includeTee {
    NSMutableDictionary *cd = [NSMutableDictionary dictionary];
    cd[@"req_content"] = @"ticket,path,timestamp";
    cd[@"req_sign_ree"] = [self reqSignReeForPath:path ts:ts xtt:xtt];
    cd[@"timestamp"] = @(ts);
    if (includeTee && self.teeKey) {
        NSString *msg = [NSString stringWithFormat:@"ticket=%@&path=%@&timestamp=%lld", xtt ?: @"", path, ts];
        CFErrorRef err = NULL;
        NSData *sig = CFBridgingRelease(SecKeyCreateSignature(self.teeKey, kSecKeyAlgorithmECDSASignatureMessageX962SHA256,
                                                             (__bridge CFDataRef)[msg dataUsingEncoding:NSUTF8StringEncoding], &err));
        if (sig) cd[@"req_sign"] = B64(sig);
        if (self.state[@"tsSign"]) cd[@"ts_sign"] = self.state[@"tsSign"];
    }
    if (self.state[@"tsSignRee"]) cd[@"ts_sign_ree"] = self.state[@"tsSignRee"];
    NSData *json = [NSJSONSerialization dataWithJSONObject:cd options:0 error:NULL];
    return B64(json);
}
- (NSString *)staticSignForSecTs:(NSString *)secTs {
    if (!secTs.length || !self.teeKey) return nil;
    NSString *msg = [NSString stringWithFormat:@"sec_ts=%@", secTs];
    NSData *digest = SHA256([msg dataUsingEncoding:NSUTF8StringEncoding]);
    CFErrorRef err = NULL;
    NSData *sig = CFBridgingRelease(SecKeyCreateSignature(self.teeKey, kSecKeyAlgorithmECDSASignatureMessageX962SHA256, (__bridge CFDataRef)digest, &err));
    return sig ? B64(sig) : nil;
}
- (NSString *)csrBase64Pem {
    NSData *pub = [[NSData alloc] initWithBase64EncodedString:[self pubB64Of:self.teeKey] options:0];
    // subject CN=bd-ticket-guard
    NSData *cnOid = DerOID((const uint8_t[]){0x55,0x04,0x03}, 3);
    NSData *atv = DerSeq(@[cnOid, DerUTF8(@"bd-ticket-guard")]);
    NSData *rdn = DerSet(@[atv]);
    NSData *subject = DerSeq(@[rdn]);
    NSData *algId = DerSeq(@[DerOID((const uint8_t[]){0x2a,0x86,0x48,0xce,0x3d,0x02,0x01}, 7),
                              DerOID((const uint8_t[]){0x2a,0x86,0x48,0xce,0x3d,0x03,0x01,0x07}, 8)]);
    NSData *spki = DerSeq(@[algId, DerBitString(pub)]);
    NSData *attrs = DerTLV(0xa0, [NSData data]);
    NSData *cri = DerSeq(@[DerInt(0), subject, spki, attrs]);
    CFErrorRef err = NULL;
    NSData *sig = CFBridgingRelease(SecKeyCreateSignature(self.teeKey, kSecKeyAlgorithmECDSASignatureMessageX962SHA256, (__bridge CFDataRef)cri, &err));
    if (!sig) return nil;
    NSData *sigAlg = DerSeq(@[DerOID((const uint8_t[]){0x2a,0x86,0x48,0xce,0x3d,0x04,0x03,0x02}, 8)]);
    NSData *csr = DerSeq(@[cri, sigAlg, DerBitString(sig)]);
    NSString *b64 = B64(csr);
    NSMutableString *pem = [NSMutableString stringWithString:@"-----BEGIN CERTIFICATE REQUEST-----\n"];
    for (NSUInteger i = 0; i < b64.length; i += 64) {
        NSUInteger len = MIN((NSUInteger)64, b64.length - i);
        [pem appendString:[b64 substringWithRange:NSMakeRange(i, len)]]; [pem appendString:@"\n"];
    }
    [pem appendString:@"-----END CERTIFICATE REQUEST-----\n"];
    return B64([pem dataUsingEncoding:NSUTF8StringEncoding]);
}
- (NSDictionary *)commonQueryWithExtra:(NSDictionary *)extra {
    NSMutableDictionary *p = [NSMutableDictionary dictionaryWithDictionary:@{
        @"is_dora_user":@"0", @"aid":@"482431", @"flow_build_job_id":@"1012012015", @"flow_process_name":@"Grace",
        @"ac":@"WIFI", @"app_name":@"nova_ai", @"doubao_update_version_code":@"16020041", @"os_version":@"27.0.1",
        @"iid":@"1650790209464920", @"update_version_code":@"16020041", @"app_version":@"16.2.0", @"version_name":@"16.2.0",
        @"screen_width":@"428.0", @"screen_height":@"926.0", @"user_is_login":@"0", @"use_new_token_expire_rule":@"1",
        @"klink_egdi":@"AAKvm8bWDPEWFz-x55bSymUFESBSg_n23RwpAvwJIr-CwcMyD_L5S6aL", @"app_version_in_dbact_sdk":@"16.2.0.41",
        @"doubao_account_sdk_version":@"0.0.2", @"flow_build_branch":@"release/261207", @"device_id":@"1650790209460824",
        @"device_brand":@"iPhone", @"resolution":@"1284*2778", @"os_type":@"5", @"app_language":@"zh",
        @"flow_app_variant":@"doubao", @"system_language_detail":@"zh-CN", @"passport_support_flow":@"flow_ban,verify",
        @"tz_name":@"Asia/Shanghai", @"region":@"CN", @"pkg_type":@"release_version", @"dora_status":@"0",
        @"passport-sdk-version":@"5.19.0", @"ssmix":@"a", @"carrier":@"", @"mcc_mnc":@"6553565535", @"channel":@"App Store",
        @"flow_git_commit_id":@"b8a278543280955fb12b773765c3452181eb9171", @"install_id":@"1650790209464920",
        @"openudid":@"", @"disable_dynamic_renewal":@"0", @"carrier_region":@"", @"is_from_ttaccountsdk":@"1",
        @"doubao_device_type":@"iPhone14,3", @"version_code":@"16.2.0", @"doubao_device_brand":@"iPhone", @"uid":@"",
        @"cellularProvider":@"App Store", @"is_new_user":@"0", @"device_type":@"iPhone14,3", @"build_number":@"16020041",
        @"enterprise_mode":@"0", @"device_platform":@"iphone", @"use-olympus-account":@"1", @"terminal_type":@"4",
        @"language":@"zh", @"flow_process_id":@"3366", @"doubao_device_platform":@"iphone", @"sim_region":@"",
        @"multi_login":@"1", @"identity_token_client_request":@"1", @"doubao_os_version":@"27.0.1",
        @"ttnet_heartbeat_interval":@"15", @"ttnet_timeout_millis":@"15000"
    }];
    if (extra) [p addEntriesFromDictionary:extra];
    return p;
}
- (NSDictionary *)guardHeadersForPath:(NSString *)path includeTee:(BOOL)includeTee {
    long long ts = (long long)[[NSDate date] timeIntervalSince1970];
    NSString *xtt = self.state[@"xtt"] ?: @"";
    NSMutableDictionary *h = [NSMutableDictionary dictionary];
    h[@"bd-ticket-guard-client-data"] = [self clientDataJSONWithPath:path ts:ts xtt:xtt includeTee:includeTee];
    NSString *teePub = [self pubB64Of:self.teeKey];
    if (teePub) h[@"bd-ticket-guard-client-cert"] = B64([[@"pub." stringByAppendingString:teePub] dataUsingEncoding:NSUTF8StringEncoding]);
    NSString *reePub = [self reePubB64];
    if (reePub) h[@"bd-ticket-guard-ree-public-key"] = reePub;
    h[@"bd-ticket-guard-server-cert-sn"] = kServerSn;
    if (self.state[@"keySign"]) h[@"bd-ticket-guard-key-sign"] = self.state[@"keySign"];
    if (self.state[@"secTs"]) {
        NSString *ss = [self staticSignForSecTs:self.state[@"secTs"]];
        if (ss) h[@"bd-ticket-guard-static-sign"] = ss;
        h[@"bd-ticket-guard-sec-ts"] = self.state[@"secTs"];
    }
    if (self.state[@"tsSign"]) h[@"bd-ticket-guard-static-ts-sign"] = self.state[@"tsSign"];
    h[@"bd-ticket-guard-iteration-version"] = @"3";
    h[@"bd-ticket-guard-version"] = @"3";
    return h;
}
// ---- HTTP ----
- (NSDictionary *)request:(NSString *)method path:(NSString *)path form:(NSDictionary *)form extraQuery:(NSDictionary *)extra headers:(NSDictionary *)extraHeaders {
    NSMutableDictionary *q = [(NSMutableDictionary *)[self commonQueryWithExtra:extra] mutableCopy];
    NSURLComponents *comp = [NSURLComponents componentsWithString:[kHost stringByAppendingString:path]];
    NSMutableArray *items = [NSMutableArray array];
    for (NSString *k in q) [items addObject:[NSURLQueryItem queryItemWithName:k value:[NSString stringWithFormat:@"%@", q[k]]]];
    comp.queryItems = items;
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:comp.URL];
    req.HTTPMethod = method;
    req.timeoutInterval = 30;
    [req setValue:@"Grace 16.2.0 rv:16020041 (iPhone; iOS 27.0.1; zh_CN) Cronet" forHTTPHeaderField:@"User-Agent"];
    [req setValue:@"*/*" forHTTPHeaderField:@"Accept"];
    [req setValue:@"zh-CN,zh;q=0.9" forHTTPHeaderField:@"Accept-Language"];
    [req setValue:@"request_api_type_json" forHTTPHeaderField:@"x-ttnet-request-api-type"];
    [req setValue:@"4.0.2" forHTTPHeaderField:@"x-vc-bdturing-sdk-version"];
    [req setValue:@"t=0;n=0" forHTTPHeaderField:@"x-tt-request-tag"];
    [req setValue:[NSString stringWithFormat:@"%lld", (long long)([[NSDate date] timeIntervalSince1970] * 1000)] forHTTPHeaderField:@"tt-request-time"];
    if (self.state[@"xtt"]) {
        [req setValue:self.state[@"xtt"] forHTTPHeaderField:@"x-Tt-Token"];
    }
    if (self.state[@"supplement"]) [req setValue:self.state[@"supplement"] forHTTPHeaderField:@"x-tt-token-supplement"];
    if (self.state[@"tokenTlb"]) [req setValue:self.state[@"tokenTlb"] forHTTPHeaderField:@"token-tlb-tag"];
    if (self.state[@"sessionTlb"]) [req setValue:self.state[@"sessionTlb"] forHTTPHeaderField:@"session-tlb-tag"];
    if (self.state[@"csrf"]) [req setValue:self.state[@"csrf"] forHTTPHeaderField:@"x-tt-passport-csrf-token"];
    if (self.state[@"mfa"]) [req setValue:self.state[@"mfa"] forHTTPHeaderField:@"x-tt-passport-mfa-token"];
    if (self.state[@"uid"] && self.state[@"sessionid"]) [req setValue:[NSString stringWithFormat:@"%@%%3A%@", self.state[@"uid"], self.state[@"sessionid"]] forHTTPHeaderField:@"x-tt-multi-sids"];
    for (NSString *k in extraHeaders) [req setValue:extraHeaders[k] forHTTPHeaderField:k];
    if (form) {
        [req setValue:@"application/x-www-form-urlencoded" forHTTPHeaderField:@"Content-Type"];
        NSMutableArray *pairs = [NSMutableArray array];
        for (NSString *k in form) {
            NSString *v = [NSString stringWithFormat:@"%@", form[k]];
            NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._*"];
            NSString *ek = [k stringByAddingPercentEncodingWithAllowedCharacters:allowed] ?: k;
            NSString *ev = [v stringByAddingPercentEncodingWithAllowedCharacters:allowed] ?: v;
            // '+' should be percent-encoded in form values
            ev = [ev stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"];
            [pairs addObject:[NSString stringWithFormat:@"%@=%@", ek, ev]];
        }
        req.HTTPBody = [[pairs componentsJoinedByString:@"&"] dataUsingEncoding:NSUTF8StringEncoding];
    }
    __block NSDictionary *result = nil;
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    NSURLSessionDataTask *task = [[NSURLSession sharedSession] dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *resp, NSError *error) {
        NSHTTPURLResponse *hr = [resp isKindOfClass:[NSHTTPURLResponse class]] ? (NSHTTPURLResponse *)resp : nil;
        NSString *body = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : @"";
        result = @{ @"status": @(hr ? hr.statusCode : -1), @"headers": hr ? hr.allHeaderFields : @{}, @"body": body ?: @"", @"error": error ? error.localizedDescription : @"" };
        dispatch_semaphore_signal(sem);
    }];
    [task resume];
    dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(35 * NSEC_PER_SEC)));
    if (!result) result = @{ @"status": @-2, @"headers": @{}, @"body": @"", @"error": @"timeout" };
    NSDictionary *hdrs = result[@"headers"] ?: @{};
    NSMutableDictionary *lower = [NSMutableDictionary dictionary];
    for (NSString *k in hdrs) lower[[k lowercaseString]] = hdrs[k];
    [self appendLog:@"== %@ %@ -> HTTP %@ %@\n", method, path, result[@"status"], result[@"error"]];
    for (NSString *k in lower) if ([k hasPrefix:@"bd-ticket-guard"] || [k isEqualToString:@"x-tt-token"] || [k isEqualToString:@"x-tt-logid"] || [k isEqualToString:@"set-cookie"]) {
        NSString *v = [lower[k] description]; if (v.length > 160) v = [v substringToIndex:160];
        [self appendLog:@"  H %@: %@\n", k, v];
    }
    NSString *b = result[@"body"]; if (b.length > 600) b = [b substringToIndex:600];
    [self appendLog:@"  B %@\n", b];
    return @{ @"status": result[@"status"], @"headers": lower, @"body": result[@"body"], @"json": [self jsonOf:result[@"body"]] };
}
- (id)jsonOf:(NSString *)s {
    if (!s.length) return nil;
    return [NSJSONSerialization JSONObjectWithData:[s dataUsingEncoding:NSUTF8StringEncoding] options:0 error:NULL];
}
- (void)absorbResponse:(NSDictionary *)r {
    NSDictionary *h = r[@"headers"];
    if (h[@"bd-ticket-guard-sec-ts"]) self.state[@"secTs"] = h[@"bd-ticket-guard-sec-ts"];
    if (h[@"bd-ticket-guard-ts"]) self.state[@"serverTs"] = [h[@"bd-ticket-guard-ts"] description];
    if (h[@"x-tt-token"]) self.state[@"xtt"] = h[@"x-tt-token"];
    if (h[@"bd-ticket-guard-key-sign"]) self.state[@"keySign"] = h[@"bd-ticket-guard-key-sign"];
    if (h[@"x-tt-token-supplement"]) self.state[@"supplement"] = h[@"x-tt-token-supplement"];
    if (h[@"token-tlb-tag"]) self.state[@"tokenTlb"] = h[@"token-tlb-tag"];
    if (h[@"session-tlb-tag"]) self.state[@"sessionTlb"] = h[@"session-tlb-tag"];
    if (h[@"bd-ticket-guard-ts"]) { }
    // json fields
    id j = r[@"json"];
    if ([j isKindOfClass:[NSDictionary class]]) {
        id data = j[@"data"];
        if ([data isKindOfClass:[NSDictionary class]]) {
            if (data[@"x_token"]) self.state[@"xtt"] = data[@"x_token"];
            if (data[@"x_tt_token"]) self.state[@"xtt"] = data[@"x_tt_token"];
            if (data[@"ts_sign"]) self.state[@"tsSign"] = data[@"ts_sign"];
            if (data[@"ts_sign_ree"]) self.state[@"tsSignRee"] = data[@"ts_sign_ree"];
            if (data[@"key_sign"]) self.state[@"keySign"] = data[@"key_sign"];
            if (data[@"cert"]) self.clientCertPem = [data[@"cert"] isKindOfClass:[NSString class]] ? data[@"cert"] : self.clientCertPem;
        }
    }
    // cookies
    NSArray *cookies = [[NSHTTPCookieStorage sharedHTTPCookieStorage] cookies];
    for (NSHTTPCookie *c in cookies) {
        if ([c.domain containsString:@"doubao.com"] || [c.domain containsString:@"snssdk.com"]) {
            if ([c.name isEqualToString:@"passport_csrf_token"]) self.state[@"csrf"] = c.value;
            if ([c.name isEqualToString:@"passport_mfa_token"]) self.state[@"mfa"] = c.value;
            if ([c.name isEqualToString:@"sessionid"]) self.state[@"sessionid"] = c.value;
            if ([c.name isEqualToString:@"uid_tt"]) self.state[@"uid"] = c.value;
        }
    }
    [self saveState];
}

- (void)runInitAndSend {
    dispatch_async(dispatch_get_global_queue(0, 0), ^{
        NSError *e = nil;
        if (!self.teeKey) self.teeKey = [self loadOrCreateTeeKey:&e];
        if (!self.reeKey) [self loadOrCreateReeKey];
        [self deriveSymKeyIfNeeded];
        [self appendLog:@"tee=%s ree=%s\n", self.teeKey ? "ok" : "nil", self.reeKey ? "ok" : "nil"];
        if (!self.teeKey || !self.reeKey) return;
        [self appendLog:@"teePub=%@\n", [self pubB64Of:self.teeKey]];
        [self appendLog:@"reePub=%@\n", [self reePubB64]];
        // 1) token beat（带上已有 xtt/guard；若失败继续）
        NSDictionary *r = [self request:@"GET" path:@"/passport/token/beat/v2/" form:nil extraQuery:nil headers:[self guardHeadersForPath:@"/passport/token/beat/v2/" includeTee:NO]];
        [self absorbResponse:r];
        // 2) get_sec_ts
        r = [self request:@"POST" path:@"/passport/user_info/get_sec_ts/" form:@{} extraQuery:nil headers:[self guardHeadersForPath:@"/passport/user_info/get_sec_ts/" includeTee:NO]];
        [self absorbResponse:r];
        // 3) get_client_cert (CSR)
        NSString *csr = [self csrBase64Pem];
        [self appendLog:@"csr len=%lu\n", (unsigned long)csr.length];
        NSDictionary *gh = [self guardHeadersForPath:@"/passport/ticket_guard/get_client_cert/" includeTee:NO];
        r = [self request:@"POST" path:@"/passport/ticket_guard/get_client_cert/" form:@{@"csr": csr ?: @"", @"server_data": @"1"} extraQuery:nil headers:gh];
        [self absorbResponse:r];
        // 4) send_code
        NSString *mobile = MixHex([@"+86" stringByAppendingString:self.phone]);
        NSDictionary *form = @{@"mobile": mobile, @"type": @"3731", @"captcha": @"", @"unbind_exist": @"0"};
        gh = [self guardHeadersForPath:@"/passport/mobile/send_code/" includeTee:YES];
        r = [self request:@"POST" path:@"/passport/mobile/send_code/" form:form extraQuery:@{@"mix_mode": @"1"} headers:gh];
        [self absorbResponse:r];
        [self appendLog:@"DONE init/send\n"];
    });
}
- (void)runLogin:(NSString *)code {
    dispatch_async(dispatch_get_global_queue(0, 0), ^{
        if (!self.teeKey) self.teeKey = [self loadOrCreateTeeKey:NULL];
        if (!self.reeKey) [self loadOrCreateReeKey];
        if (code.length == 0) { [self appendLog:@"no code\n"]; return; }
        NSDictionary *form = @{@"mobile": MixHex([@"+86" stringByAppendingString:self.phone]), @"code": MixHex(code)};
        NSDictionary *gh = [self guardHeadersForPath:@"/passport/mobile/sms_login/" includeTee:YES];
        NSDictionary *r = [self request:@"POST" path:@"/passport/mobile/sms_login/" form:form extraQuery:@{@"mix_mode": @"1"} headers:gh];
        [self absorbResponse:r];
        // oauth
        r = [self request:@"POST" path:@"/passport/auth/get_oauth_token/v2/" form:@{@"platform_app_id": @"8943"} extraQuery:nil headers:[self guardHeadersForPath:@"/passport/auth/get_oauth_token/v2/" includeTee:NO]];
        [self absorbResponse:r];
        r = [self request:@"GET" path:@"/passport/account/info/v2/" form:nil extraQuery:@{@"scene": @"boot"} headers:[self guardHeadersForPath:@"/passport/account/info/v2/" includeTee:NO]];
        [self absorbResponse:r];
        [self appendLog:@"DONE login cookies=%lu\n", (unsigned long)[[NSHTTPCookieStorage sharedHTTPCookieStorage].cookies count]];
    });
}
@end

// ---------------- UI ----------------
@interface AppDelegate : UIResponder <UIApplicationDelegate>
@property (strong, nonatomic) UIWindow *window;
@end
@implementation AppDelegate
- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions {
    self.window = [[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    UIViewController *vc = [UIViewController new];
    vc.view.backgroundColor = [UIColor whiteColor];
    UITextView *tv = [[UITextView alloc] initWithFrame:CGRectZero];
    tv.editable = NO; tv.font = [UIFont monospacedSystemFontOfSize:10 weight:UIFontWeightRegular];
    tv.translatesAutoresizingMaskIntoConstraints = NO;
    UITextField *codeField = [[UITextField alloc] initWithFrame:CGRectZero];
    codeField.placeholder = @"SMS code"; codeField.borderStyle = UITextBorderStyleRoundedRect;
    codeField.translatesAutoresizingMaskIntoConstraints = NO; codeField.keyboardType = UIKeyboardTypeNumberPad;
    UIButton *sendBtn = [UIButton buttonWithType:UIButtonTypeSystem];
    [sendBtn setTitle:@"Init + SendCode" forState:UIControlStateNormal];
    sendBtn.translatesAutoresizingMaskIntoConstraints = NO;
    UIButton *loginBtn = [UIButton buttonWithType:UIButtonTypeSystem];
    [loginBtn setTitle:@"Login" forState:UIControlStateNormal];
    loginBtn.translatesAutoresizingMaskIntoConstraints = NO;
    [vc.view addSubview:tv]; [vc.view addSubview:codeField]; [vc.view addSubview:sendBtn]; [vc.view addSubview:loginBtn];
    UILayoutGuide *g = vc.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [tv.topAnchor constraintEqualToAnchor:g.topAnchor constant:8], [tv.leadingAnchor constraintEqualToAnchor:g.leadingAnchor constant:8],
        [tv.trailingAnchor constraintEqualToAnchor:g.trailingAnchor constant:-8], [tv.bottomAnchor constraintEqualToAnchor:codeField.topAnchor constant:-8],
        [codeField.leadingAnchor constraintEqualToAnchor:g.leadingAnchor constant:8], [codeField.widthAnchor constraintEqualToConstant:110],
        [codeField.bottomAnchor constraintEqualToAnchor:g.bottomAnchor constant:-8], [codeField.heightAnchor constraintEqualToConstant:36],
        [sendBtn.leadingAnchor constraintEqualToAnchor:codeField.trailingAnchor constant:8], [sendBtn.centerYAnchor constraintEqualToAnchor:codeField.centerYAnchor],
        [loginBtn.leadingAnchor constraintEqualToAnchor:sendBtn.trailingAnchor constant:12], [loginBtn.centerYAnchor constraintEqualToAnchor:codeField.centerYAnchor],
    ]];
    LoginEngine *engine = [[LoginEngine alloc] initWithTextView:tv];
    objc_setAssociatedObject(vc, "engine", engine, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(sendBtn, "engine", engine, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(loginBtn, "engine", engine, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [sendBtn addTarget:vc action:@selector(onSend:) forControlEvents:UIControlEventTouchUpInside];
    [loginBtn addTarget:vc action:@selector(onLogin:) forControlEvents:UIControlEventTouchUpInside];
    objc_setAssociatedObject(vc, "codeField", codeField, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    self.window.rootViewController = vc;
    [self.window makeKeyAndVisible];
    return YES;
}
@end
@implementation UIViewController (NativeLoginActions)
- (void)onSend:(UIButton *)b { LoginEngine *e = objc_getAssociatedObject(b, "engine"); [e runInitAndSend]; }
- (void)onLogin:(UIButton *)b {
    LoginEngine *e = objc_getAssociatedObject(b, "engine");
    UITextField *f = objc_getAssociatedObject(self, "codeField");
    [e runLogin:[f.text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]]];
}
@end
int main(int argc, char *argv[]) { @autoreleasepool { return UIApplicationMain(argc, argv, nil, NSStringFromClass([AppDelegate class])); } }

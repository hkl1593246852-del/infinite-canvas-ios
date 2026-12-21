const fs = require("fs");
const path = require("path");
const { IOSConfig, withXcodeProject } = require("@expo/config-plugins");

const SWIFT = `import Foundation
import WebKit
import CryptoKit
import React

@objc(DoubaoCookies)
class DoubaoCookies: NSObject {
    @objc(getCookies:rejecter:)
    func getCookies(resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        var rows: [String: [String: Any]] = [:]
        let group = DispatchGroup()

        group.enter()
        WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
            for cookie in cookies {
                let key = "\\(cookie.name)|\\(cookie.domain)|\\(cookie.path)"
                var row: [String: Any] = [
                    "name": cookie.name,
                    "value": cookie.value,
                    "domain": cookie.domain,
                    "path": cookie.path,
                    "isHttpOnly": cookie.isHTTPOnly,
                    "isSecure": cookie.isSecure
                ]
                if let expires = cookie.expiresDate {
                    row["isSession"] = false
                    row["expires"] = expires.timeIntervalSince1970
                } else {
                    row["isSession"] = true
                }
                rows[key] = row
            }
            group.leave()
        }

        if let shared = HTTPCookieStorage.shared.cookies {
            for cookie in shared {
                let key = "\\(cookie.name)|\\(cookie.domain)|\\(cookie.path)"
                if rows[key] != nil { continue }
                var row: [String: Any] = [
                    "name": cookie.name,
                    "value": cookie.value,
                    "domain": cookie.domain,
                    "path": cookie.path,
                    "isHttpOnly": cookie.isHTTPOnly,
                    "isSecure": cookie.isSecure
                ]
                if let expires = cookie.expiresDate {
                    row["isSession"] = false
                    row["expires"] = expires.timeIntervalSince1970
                } else {
                    row["isSession"] = true
                }
                rows[key] = row
            }
        }

        group.notify(queue: .main) {
            resolve(Array(rows.values))
        }
    }

    @objc static func requiresMainQueueSetup() -> Bool {
        return false
    }

    static func collectDoubaoCookies() -> [[String: Any]] {
        var rows: [[String: Any]] = []
        if let shared = HTTPCookieStorage.shared.cookies {
            for cookie in shared {
                let domain = cookie.domain.lowercased()
                if !domain.contains("doubao.com") { continue }
                var row: [String: Any] = [
                    "name": cookie.name,
                    "value": cookie.value,
                    "domain": cookie.domain,
                    "path": cookie.path,
                    "isHttpOnly": cookie.isHTTPOnly,
                    "isSecure": cookie.isSecure
                ]
                if let expires = cookie.expiresDate {
                    row["isSession"] = false
                    row["expires"] = expires.timeIntervalSince1970
                } else {
                    row["isSession"] = true
                }
                rows.append(row)
            }
        }
        return rows
    }

    private static func hexString(_ data: Data) -> String {
        return data.map { String(format: "%02x", $0) }.joined()
    }

    private static func bytesFromHex(_ hex: String) -> Data {
        var result = Data()
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2)
            if let byte = UInt8(hex[index..<next], radix: 16) {
                result.append(byte)
            }
            index = next
        }
        return result
    }

    private static func hmacHex(key: Data, message: Data) -> String {
        let mac = HMAC<SHA256>.authenticationCode(for: message, using: SymmetricKey(data: key))
        return hexString(Data(mac))
    }

    @objc(aidSign:path:ts:resolver:rejecter:)
    func aidSign(_ aid: String, path: String, ts: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        let appKey = "2094abfcccefaeaffd24c622475fba10"
        let first = DoubaoCookies.hmacHex(key: Data(ts.utf8), message: Data(appKey.utf8))
        let keyData = DoubaoCookies.bytesFromHex(first)
        var seed = Data()
        var previous = ""
        var counter: UInt8 = 0
        while seed.count < 32 {
            counter = counter &+ 1
            var message = DoubaoCookies.bytesFromHex(previous)
            message.append(counter)
            previous = DoubaoCookies.hmacHex(key: keyData, message: message)
            seed.append(DoubaoCookies.bytesFromHex(previous))
        }
        let final = DoubaoCookies.hmacHex(key: Data(seed.prefix(32)), message: Data("aid=\(aid)&path=\(path)&ts=\(ts)".utf8))
        resolve(final)
    }

    @objc(getCsrf:deviceId:resolver:rejecter:)
    func getCsrf(_ aid: String, deviceId: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        var components = URLComponents(string: "https://accounts.doubao.com/passport/safe/csrf_token/")
        components?.queryItems = [
            URLQueryItem(name: "version_code", value: "20800"),
            URLQueryItem(name: "language", value: "zh"),
            URLQueryItem(name: "device_platform", value: "desktop"),
            URLQueryItem(name: "aid", value: aid),
            URLQueryItem(name: "pkg_type", value: "release_version"),
            URLQueryItem(name: "region", value: ""),
            URLQueryItem(name: "device_id", value: deviceId),
            URLQueryItem(name: "use-olympus-account", value: "1")
        ]
        guard let url = components?.url else {
            reject("bad_url", "URL invalid", nil)
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.setValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.40.8", forHTTPHeaderField: "User-Agent")
        request.setValue("zh-CN,zh;q=0.9", forHTTPHeaderField: "Accept-Language")
        request.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
        request.setValue("https://www.doubao.com", forHTTPHeaderField: "Origin")
        request.setValue("https://www.doubao.com/", forHTTPHeaderField: "Referer")
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpShouldSetCookies = true
        config.httpCookieAcceptPolicy = .always
        let session = URLSession(configuration: config)
        session.dataTask(with: request) { data, _, error in
            if let error = error {
                reject("network", error.localizedDescription, error)
                return
            }
            var csrf = ""
            if let data = data, let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let payload = obj["data"] as? [String: Any], let value = payload["passport_csrf_token"] as? String {
                csrf = value
            }
            if csrf.isEmpty {
                csrf = HTTPCookieStorage.shared.cookies?.first(where: { $0.name == "passport_csrf_token" && $0.domain.contains("doubao.com") })?.value ?? ""
            }
            if csrf.isEmpty {
                reject("csrf", "CSRF token missing", nil)
            } else {
                resolve(csrf)
            }
        }.resume()
    }

    @objc(postForm:body:csrf:aidSign:resolver:rejecter:)
    func postForm(_ urlString: String, body: String, csrf: String, aidSign: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let url = URL(string: urlString) else {
            reject("bad_url", "URL invalid", nil)
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = body.data(using: .utf8)
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.40.8", forHTTPHeaderField: "User-Agent")
        request.setValue("zh-CN,zh;q=0.9", forHTTPHeaderField: "Accept-Language")
        request.setValue("*/*", forHTTPHeaderField: "Accept")
        request.setValue("https://www.doubao.com", forHTTPHeaderField: "Origin")
        request.setValue("https://www.doubao.com/", forHTTPHeaderField: "Referer")
        request.setValue(String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(8)), forHTTPHeaderField: "x-tt-passport-trace-id")
        if !csrf.isEmpty {
            request.setValue(csrf, forHTTPHeaderField: "x-tt-passport-csrf-token")
        }
        if !aidSign.isEmpty {
            request.setValue(aidSign, forHTTPHeaderField: "x-tt-passport-aid-sign")
        }
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpShouldSetCookies = true
        config.httpCookieAcceptPolicy = .always
        let session = URLSession(configuration: config)
        session.dataTask(with: request) { data, response, error in
            if let error = error {
                reject("network", error.localizedDescription, error)
                return
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            let cookies = DoubaoCookies.collectDoubaoCookies()
            resolve(["status": status, "body": text, "cookies": cookies])
        }.resume()
    }

    @objc(clearCookies:rejecter:)
    func clearCookies(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        if let cookies = HTTPCookieStorage.shared.cookies {
            for cookie in cookies where cookie.domain.lowercased().contains("doubao.com") {
                HTTPCookieStorage.shared.deleteCookie(cookie)
            }
        }
        resolve(nil)
    }

    @objc(postNative:body:headers:cookies:resolver:rejecter:)
    func postNative(_ urlString: String, body: String, headers: NSDictionary, cookies: NSArray, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let url = URL(string: urlString) else {
            reject("bad_url", "URL invalid", nil)
            return
        }
        if let rows = cookies as? [[String: Any]] {
            for row in rows {
                guard let name = row["name"] as? String, let value = row["value"] as? String, let domain = row["domain"] as? String else { continue }
                var props: [HTTPCookiePropertyKey: Any] = [
                    .name: name,
                    .value: value,
                    .domain: domain,
                    .path: (row["path"] as? String) ?? "/"
                ]
                if (row["isSecure"] as? Bool) == true || (row["secure"] as? Bool) == true {
                    props[.secure] = "TRUE"
                }
                if (row["isHttpOnly"] as? Bool) == true || (row["httpOnly"] as? Bool) == true {
                    props[.httpOnly] = "TRUE"
                }
                if let expires = row["expires"] as? Double, expires > 0 {
                    props[.expires] = Date(timeIntervalSince1970: expires)
                }
                if let cookie = HTTPCookie(properties: props) {
                    HTTPCookieStorage.shared.setCookie(cookie)
                }
            }
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = body.data(using: .utf8)
        if let dict = headers as? [String: Any] {
            for (key, value) in dict {
                if let text = value as? String {
                    request.setValue(text, forHTTPHeaderField: key)
                }
            }
        }
        if request.value(forHTTPHeaderField: "Content-Type") == nil {
            request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        }
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpShouldSetCookies = true
        config.httpCookieAcceptPolicy = .always
        let session = URLSession(configuration: config)
        session.dataTask(with: request) { data, response, error in
            if let error = error {
                reject("network", error.localizedDescription, error)
                return
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            let cookies = DoubaoCookies.collectDoubaoCookies()
            resolve(["status": status, "body": text, "cookies": cookies])
        }.resume()
    }
}
`;

const BRIDGE = `#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(DoubaoCookies, NSObject)
RCT_EXTERN_METHOD(getCookies:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getCsrf:(NSString *)aid deviceId:(NSString *)deviceId resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(aidSign:(NSString *)aid path:(NSString *)path ts:(NSString *)ts resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(postForm:(NSString *)url body:(NSString *)body csrf:(NSString *)csrf aidSign:(NSString *)aidSign resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(clearCookies:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(postNative:(NSString *)url body:(NSString *)body headers:(NSDictionary *)headers cookies:(NSArray *)cookies resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
@end
`;

/**
 * 把豆包手机网页登录页（WKWebView）里的 cookie 交给 JS。
 * 用原生 WKHTTPCookieStore 读取 HttpOnly 的 sessionid，纯 JS 拿不到。
 */
module.exports = function withDoubaoCookies(config) {
    return withXcodeProject(config, (mod) => {
        const projectRoot = mod.modRequest.projectRoot;
        const projectName = IOSConfig.XcodeUtils.getProjectName(projectRoot);
        const appDir = path.join(projectRoot, "ios", projectName);
        fs.mkdirSync(appDir, { recursive: true });

        const files = [
            ["DoubaoCookies.swift", SWIFT],
            ["DoubaoCookiesBridge.m", BRIDGE],
        ];
        for (const [name, content] of files) {
            const fullPath = path.join(appDir, name);
            if (!fs.existsSync(fullPath) || fs.readFileSync(fullPath, "utf8") !== content) {
                fs.writeFileSync(fullPath, content);
            }
        }

        const project = mod.modResults;
        let targetUuid;
        try {
            targetUuid = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName })?.uuid;
        } catch {
            targetUuid = undefined;
        }
        for (const [name] of files) {
            const filepath = `${projectName}/${name}`;
            IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
                filepath,
                groupName: projectName,
                project,
                targetUuid,
            });
        }
        return mod;
    });
};

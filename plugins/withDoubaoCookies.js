const fs = require("fs");
const path = require("path");
const { IOSConfig, withXcodeProject } = require("@expo/config-plugins");

const SWIFT = `import Foundation
import WebKit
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

    @objc(postForm:body:csrf:resolver:rejecter:)
    func postForm(_ urlString: String, body: String, csrf: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let url = URL(string: urlString) else {
            reject("bad_url", "URL invalid", nil)
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = body.data(using: .utf8)
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("com.bot.doubao/16020041 CFNetwork/1490.0.4 Darwin/23.0.0", forHTTPHeaderField: "User-Agent")
        request.setValue("zh-CN,zh;q=0.9", forHTTPHeaderField: "Accept-Language")
        request.setValue("*/*", forHTTPHeaderField: "Accept")
        if !csrf.isEmpty {
            request.setValue(csrf, forHTTPHeaderField: "x-tt-passport-csrf-token")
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
RCT_EXTERN_METHOD(postForm:(NSString *)url body:(NSString *)body csrf:(NSString *)csrf resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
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

#import <UIKit/UIKit.h>
#import <Foundation/Foundation.h>
#import <objc/message.h>
#import <objc/runtime.h>
#import <dlfcn.h>

static void SimLog(NSString *message) {
    NSString *line = [NSString stringWithFormat:@"[SimTest] %@\n", message];
    NSLog(@"%@", line);
    NSArray *dirs = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);
    NSString *dir = dirs.firstObject;
    NSString *path = [dir stringByAppendingPathComponent:@"simtest.log"];
    NSFileManager *fm = [NSFileManager defaultManager];
    if (![fm fileExistsAtPath:path]) {
        [line writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
    } else {
        NSFileHandle *fh = [NSFileHandle fileHandleForWritingAtPath:path];
        [fh seekToEndOfFile];
        [fh writeData:[line dataUsingEncoding:NSUTF8StringEncoding]];
        [fh closeFile];
    }
}

@interface AppDelegate : UIResponder <UIApplicationDelegate>
@property (strong, nonatomic) UIWindow *window;
@end

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions {
    self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    self.window.rootViewController = [UIViewController new];
    [self.window makeKeyAndVisible];
    SimLog(@"host launched");
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        SimLog(@"about to dlopen");
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(30 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            SimLog(@"host alive after 30s");
        });
        dispatch_async(dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_DEFAULT, 0), ^{
            NSString *path = [[[NSBundle mainBundle] bundlePath] stringByAppendingPathComponent:@"Frameworks/GraceLogin.dylib"];
            void *handle = dlopen(path.fileSystemRepresentation, RTLD_NOW | RTLD_GLOBAL);
            const char *err = dlerror();
            SimLog([NSString stringWithFormat:@"dlopen handle=%p err=%s", handle, err ? err : "none"]);
            if (!handle) {
                SimLog(@"dlopen failed");
                exit(2);
            }
            Class cls = NSClassFromString(@"TTAccount");
            SimLog([NSString stringWithFormat:@"TTAccount class=%p", cls]);
            if (!cls) {
                SimLog(@"TTAccount missing");
                exit(3);
            }
            SEL sel = NSSelectorFromString(@"currentXttToken");
            id token = ((id (*)(id, SEL))objc_msgSend)(cls, sel);
            SimLog([NSString stringWithFormat:@"token=%@", token ? [token description] : @"nil"]);
            exit(0);
        });
    });
    return YES;
}

@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, NSStringFromClass([AppDelegate class]));
    }
}

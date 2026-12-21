#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <objc/message.h>
#import <objc/runtime.h>

static void GraceProbeLog(NSString *message) {
    NSString *line = [NSString stringWithFormat:@"[GraceLoginProbe] %@", message];
    NSLog(@"%@", line);
    NSString *path = [NSTemporaryDirectory() stringByAppendingPathComponent:@"graceloginprobe.log"];
    NSFileManager *fm = [NSFileManager defaultManager];
    if (![fm fileExistsAtPath:path]) {
        [line writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
    } else {
        NSFileHandle *fh = [NSFileHandle fileHandleForWritingAtPath:path];
        [fh seekToEndOfFile];
        [fh writeData:[[line stringByAppendingString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding]];
        [fh closeFile];
    }
}

static void GraceProbeRun(void) {
    @autoreleasepool {
        Class cls = NSClassFromString(@"TTAccount");
        if (!cls) {
            GraceProbeLog(@"TTAccount class missing");
            return;
        }
        unsigned int count = 0;
        Method *methods = class_copyMethodList(cls, &count);
        GraceProbeLog([NSString stringWithFormat:@"TTAccount loaded, instance method count=%u", count]);
        free(methods);

        unsigned int metaCount = 0;
        Method *metaMethods = class_copyMethodList(object_getClass(cls), &metaCount);
        GraceProbeLog([NSString stringWithFormat:@"TTAccount class method count=%u", metaCount]);
        free(metaMethods);

        SEL sel = NSSelectorFromString(@"currentXttToken");
        if (![cls respondsToSelector:sel]) {
            GraceProbeLog(@"currentXttToken selector missing");
            return;
        }
        id token = ((id (*)(id, SEL))objc_msgSend)(cls, sel);
        if (!token) {
            GraceProbeLog(@"currentXttToken returned nil");
            return;
        }
        NSString *text = [token description];
        NSString *prefix = text.length > 24 ? [text substringToIndex:24] : text;
        GraceProbeLog([NSString stringWithFormat:@"currentXttToken length=%lu prefix=%@", (unsigned long)text.length, prefix]);
    }
}

__attribute__((constructor)) static void GraceProbeInit(void) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        GraceProbeRun();
    });
}

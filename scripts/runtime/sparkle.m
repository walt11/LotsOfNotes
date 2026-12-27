// Loaded only in Electron's main process, on the AppKit thread.
#define NAPI_VERSION 8
#import <node_api.h>
#import <AppKit/AppKit.h>
#import <Sparkle/Sparkle.h>

static napi_threadsafe_function wake;
@interface LotsUpdates : NSObject <SPUUpdaterDelegate>
@property(nonatomic,strong) SPUStandardUpdaterController *controller;
@property(nonatomic,copy) void (^resume)(void);
@property(nonatomic,copy) NSString *message;
@property(nonatomic,copy) NSString *version;
@property(nonatomic) BOOL staged;
@property(nonatomic) BOOL restarting;
@end

@implementation LotsUpdates
- (BOOL)updater:(SPUUpdater *)updater shouldProceedWithUpdate:(SUAppcastItem *)item
    updateCheck:(SPUUpdateCheck)check error:(NSError **)error {
    NSDictionary *host = NSBundle.mainBundle.infoDictionary;
    if (item.versionString.integerValue > [host[@"CFBundleVersion"] integerValue] &&
        [item.displayVersionString compare:host[@"CFBundleShortVersionString"] options:NSNumericSearch] == NSOrderedDescending)
        return YES;
    if (error) *error = [NSError errorWithDomain:@"LotsUpdates" code:1 userInfo:@{
        NSLocalizedDescriptionKey:@"This release is older than the installed version."}];
    return NO;
}
- (void)updater:(SPUUpdater *)updater didFindValidUpdate:(SUAppcastItem *)item {
    self.version = item.displayVersionString;
    self.message = [NSString stringWithFormat:@"Version %@ is available.", self.version];
}
- (void)updaterDidNotFindUpdate:(SPUUpdater *)updater error:(NSError *)error {
    self.version = nil;
    self.message = @"You’re up to date.";
}
// A check from Settings stays inline when current. If an update exists,
// present Sparkle's standard release notes and installation choices.
- (void)updater:(SPUUpdater *)updater didFinishUpdateCycleForUpdateCheck:(SPUUpdateCheck)check
    error:(NSError *)error {
    if (check == SPUUpdateCheckUpdateInformation && !error && self.version) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (updater.canCheckForUpdates) [self.controller checkForUpdates:nil];
        });
    }
}
- (void)updater:(SPUUpdater *)updater didDownloadUpdate:(SUAppcastItem *)item {
    self.message = @"Verifying the update…";
}
- (void)updater:(SPUUpdater *)updater didAbortWithError:(NSError *)error {
    self.resume = nil;
    self.staged = self.restarting = NO;
    if (error.code != SUNoUpdateError && error.code != SUInstallationCanceledError)
        self.message = @"The update could not be verified or installed. Please try again.";
}
- (void)userDidCancelDownload:(SPUUpdater *)updater { self.message = @"Download canceled."; }
- (BOOL)updater:(SPUUpdater *)updater willInstallUpdateOnQuit:(SUAppcastItem *)item
    immediateInstallationBlock:(void (^)(void))install {
    self.staged = YES;
    self.message = @"Ready to install when you quit.";
    return NO; // Sparkle keeps ownership of the installation and its UI.
}
- (BOOL)updater:(SPUUpdater *)updater shouldPostponeRelaunchForUpdate:(SUAppcastItem *)item
    untilInvokingBlock:(void (^)(void))install {
    if (self.resume) return YES;
    self.resume = install;
    self.message = @"Waiting for notes and background work to finish…";
    if (wake) napi_call_threadsafe_function(wake, NULL, napi_tsfn_nonblocking);
    return YES;
}
- (void)updaterWillRelaunchApplication:(SPUUpdater *)updater { self.restarting = YES; }
@end

static LotsUpdates *updates;
static void cleanup(void *unused) {
    if (wake) napi_release_threadsafe_function(wake, napi_tsfn_abort);
    wake = NULL;
}
static napi_value command(napi_env env, napi_callback_info info) {
    size_t count = 4;
    napi_value args[4], result;
    char action[32] = {};
    bool value = false;
    napi_get_cb_info(env, info, &count, args, NULL, NULL);
    if (!NSThread.isMainThread || !count ||
        napi_get_value_string_utf8(env, args[0], action, sizeof(action), NULL) != napi_ok) {
        napi_throw_error(env, NULL, "Expected a main thread update command");
        return NULL;
    }
    if (count > 1) napi_get_value_bool(env, args[1], &value);
    if (!strcmp(action,"start") && !updates && count == 4) {
        if (napi_create_threadsafe_function(env,args[3],NULL,args[0],0,1,NULL,NULL,NULL,NULL,&wake) != napi_ok) {
            napi_throw_error(env,NULL,"Could not register update callback");
            return NULL;
        }
        napi_unref_threadsafe_function(env,wake);
        napi_add_env_cleanup_hook(env,cleanup,NULL);
        updates = [LotsUpdates new];
        updates.controller = [[SPUStandardUpdaterController alloc] initWithStartingUpdater:NO
            updaterDelegate:updates userDriverDelegate:nil];
        NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
        if (![defaults boolForKey:@"LotsMigratedUpdater"]) {
            [defaults setBool:value forKey:@"SUEnableAutomaticChecks"];
            bool downloads = false;
            napi_get_value_bool(env,args[2],&downloads);
            [defaults setBool:downloads forKey:@"SUAutomaticallyUpdate"];
            [defaults setBool:YES forKey:@"LotsMigratedUpdater"];
        }
        NSError *error = nil;
        if (![updates.controller.updater startUpdater:&error]) {
            napi_throw_error(env,NULL,"Could not start Sparkle");
            return NULL;
        }
    }
    SPUUpdater *u = updates.controller.updater;
    if (!strcmp(action,"download")) u.automaticallyDownloadsUpdates = value;
    if (!strcmp(action,"automatic")) u.automaticallyChecksForUpdates = value;
    if (!strcmp(action,"check") && u.canCheckForUpdates) {
        updates.message = @"Checking for updates…";
        [updates.controller checkForUpdates:nil];
    }
    if (!strcmp(action,"probe") && u.canCheckForUpdates) {
        updates.version = nil;
        updates.message = @"Checking for updates…";
        [u checkForUpdateInformation];
    }
    if (!strcmp(action,"resume") && updates.resume) {
        void (^install)(void) = updates.resume;
        updates.resume = nil;
        updates.restarting = YES;
        dispatch_async(dispatch_get_main_queue(), install);
    }
    NSDictionary *state = @{
        @"automatic":@(u.automaticallyChecksForUpdates), @"download":@(u.automaticallyDownloadsUpdates),
        @"checked":@(u.lastUpdateCheckDate.timeIntervalSince1970 * 1000),
        @"busy":@(!u.canCheckForUpdates), @"available":updates.version ?: @"",
        @"message":updates.message ?: @"Ready to check for updates.",
        @"waiting":@(updates.resume != nil), @"staged":@(updates.staged),
        @"restarting":@(updates.restarting)
    };
    NSData *data = [NSJSONSerialization dataWithJSONObject:state options:0 error:nil];
    napi_create_string_utf8(env,data.bytes,data.length,&result);
    return result;
}
NAPI_MODULE_INIT() {
    napi_value fn;
    napi_create_function(env, "updates", NAPI_AUTO_LENGTH, command, NULL, &fn);
    return fn;
}

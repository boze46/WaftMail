#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

// Values shared with the Rust callback in permission.rs.
typedef NS_ENUM(int, WaftPermission) {
    WaftUnknown, WaftNotDetermined, WaftDenied, WaftAllowed, WaftQuiet,
    WaftNoBanners, WaftNoSound
};
typedef void (*WaftPermissionCallback)(void *, WaftPermission);

void waft_notification_permission(int request, void *context, WaftPermissionCallback complete) {
    if (@available(macOS 10.14, *)) {
        // currentNotificationCenter requires a real application bundle.
        if (NSBundle.mainBundle.bundleIdentifier == nil) {
            complete(context, WaftUnknown);
            return;
        }
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        void (^readSettings)(void) = ^{
            [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                WaftPermission state = WaftUnknown;
                switch (settings.authorizationStatus) {
                    case UNAuthorizationStatusNotDetermined: state = WaftNotDetermined; break;
                    case UNAuthorizationStatusDenied: state = WaftDenied; break;
                    case UNAuthorizationStatusProvisional: state = WaftQuiet; break;
                    case UNAuthorizationStatusAuthorized: {
                        BOOL banners = settings.alertSetting == UNNotificationSettingEnabled
                            && settings.alertStyle != UNAlertStyleNone;
                        BOOL sound = settings.soundSetting == UNNotificationSettingEnabled;
                        state = banners ? (sound ? WaftAllowed : WaftNoSound)
                                        : (sound ? WaftNoBanners : WaftQuiet);
                        break;
                    }
                    default: break;
                }
                complete(context, state);
            }];
        };
        if (request) {
            [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound)
                                  completionHandler:^(BOOL granted __attribute__((unused)), NSError *error) {
                if (error) complete(context, WaftUnknown);
                else readSettings();
            }];
        } else {
            readSettings();
        }
    } else {
        complete(context, WaftUnknown);
    }
}

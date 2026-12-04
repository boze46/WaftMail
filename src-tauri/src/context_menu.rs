fn route_click(x: f64, y: f64, width: f64, height: f64) -> Option<String> {
    let (x, y) = (x / width, y / height);
    if !(0.0..1.0).contains(&x) || !(0.0..1.0).contains(&y) {
        return None;
    }
    Some(format!("window.__waftContextMenu?.({x},{y}) ?? false"))
}

#[cfg(target_os = "macos")]
mod macos {
    use super::route_click;
    use block2::RcBlock;
    use objc2::rc::{Retained, Weak};
    use objc2::runtime::AnyObject;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags, NSEventType};
    use objc2_foundation::{NSError, NSNumber, NSString};
    use objc2_web_kit::WKWebView;
    use std::cell::RefCell;
    use std::ptr::{self, NonNull};

    thread_local! {
        static MONITOR: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
    }

    pub fn install(window: &tauri::WebviewWindow) {
        if let Err(error) = window.with_webview(|native| {
            // Tauri supplies a live WKWebView on the main thread.
            let Some(view) = (unsafe { native.inner().cast::<WKWebView>().as_ref() }) else {
                return;
            };
            let webview = Weak::new(view);
            let handler = RcBlock::new(move |event: NonNull<NSEvent>| {
                let event_ref = unsafe { event.as_ref() };
                let secondary = event_ref.r#type() == NSEventType::RightMouseDown
                    || event_ref
                        .modifierFlags()
                        .contains(NSEventModifierFlags::Control);
                let Some(view) = webview.load().filter(|_| secondary) else {
                    return event.as_ptr();
                };
                let Some(mtm) = MainThreadMarker::new() else {
                    return event.as_ptr();
                };
                let Some(window) = view.window() else {
                    return event.as_ptr();
                };
                if !event_ref
                    .window(mtm)
                    .is_some_and(|owner| ptr::eq(&*owner, &*window))
                {
                    return event.as_ptr();
                }

                let bounds = view.bounds();
                let point = view.convertPoint_fromView(event_ref.locationInWindow(), None);
                let x = point.x - bounds.origin.x;
                let y = point.y - bounds.origin.y;
                let y = if view.isFlipped() {
                    y
                } else {
                    bounds.size.height - y
                };
                let Some(script) = route_click(x, y, bounds.size.width, bounds.size.height) else {
                    return event.as_ptr();
                };
                let original = unsafe { Retained::retain(event.as_ptr()).expect("live NSEvent") };
                let completion = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
                    let native_editing = unsafe { value.as_ref() }
                        .and_then(|result| result.downcast_ref::<NSNumber>())
                        .is_some_and(|handled| !handled.boolValue());
                    if error.is_null() && native_editing && window.isKeyWindow() {
                        // Dispatch directly to this window. The application monitor
                        // has already seen the click; the editor receives it once.
                        window.sendEvent(&original);
                    }
                });
                unsafe {
                    view.evaluateJavaScript_completionHandler(
                        &NSString::from_str(&script),
                        Some(&completion),
                    );
                }
                ptr::null_mut()
            });
            let token = unsafe {
                NSEvent::addLocalMonitorForEventsMatchingMask_handler(
                    NSEventMask::RightMouseDown | NSEventMask::LeftMouseDown,
                    &handler,
                )
            };
            remove();
            MONITOR.with(|monitor| monitor.replace(token));
        }) {
            tracing::warn!(%error, "Could not install the mail context menu");
        }
    }

    pub fn remove() {
        if let Some(token) = MONITOR.with(|monitor| monitor.take()) {
            unsafe { NSEvent::removeMonitor(&token) };
        }
    }
}

#[cfg(target_os = "macos")]
pub use macos::{install, remove};

#[cfg(target_os = "linux")]
pub fn install(window: &tauri::WebviewWindow) {
    use gtk::prelude::WidgetExt;
    use webkit2gtk::{HitTestResultExt, WebViewExt};

    if let Err(error) = window.with_webview(|native| {
        native
            .inner()
            .connect_context_menu(|view, _, event, target| {
                if target.context_is_editable() {
                    return false;
                }
                if let Some(script) = event.coords().and_then(|(x, y)| {
                    route_click(
                        x,
                        y,
                        view.allocated_width().into(),
                        view.allocated_height().into(),
                    )
                }) {
                    view.evaluate_javascript(
                        &script,
                        None,
                        None,
                        gtk::gio::Cancellable::NONE,
                        |_| {},
                    );
                }
                true
            });
    }) {
        tracing::warn!(%error, "Could not install the mail context menu");
    }
}

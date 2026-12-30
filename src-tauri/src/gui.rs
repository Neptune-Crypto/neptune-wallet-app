use std::sync::Arc;

#[cfg(desktop)]
use tauri::image::Image;
#[cfg(desktop)]
use tauri::menu::MenuBuilder;
#[cfg(desktop)]
use tauri::menu::MenuItemBuilder;
#[cfg(desktop)]
use tauri::tray::MouseButton;
#[cfg(desktop)]
use tauri::tray::MouseButtonState;
#[cfg(desktop)]
use tauri::tray::TrayIconBuilder;
#[cfg(desktop)]
use tauri::tray::TrayIconEvent;
#[cfg(desktop)]
use tauri::App;
#[cfg(desktop)]
use tauri::Emitter;
use tauri::Manager;
use tracing::*;

#[cfg(desktop)]
use crate::rpc::commands::get_server_url;
#[cfg(desktop)]
use crate::rpc::commands::stop_rpc_server;
use crate::rpc_client::node_name;
use crate::session_store::Memstore;

#[cfg(desktop)]
const MENU_ITEM_QUIT: &str = "Quit";
#[cfg(desktop)]
const MENUITEM_COPY_ADDR: &str = "Copy local API address";
#[cfg(desktop)]
const MENUITEM_SHOW: &str = "Show window";
// The name people see. `productName` in tauri.conf.json stays NeptuneWallet,
// because installed copies are updated under that name.
#[cfg(desktop)]
const APP_NAME: &str = "Proteus Wallet";

// Recent nightly clippy flags `tauri::generate_context!()`; older ones don't know the lint.
#[allow(unknown_lints, clippy::large_unopt_stack_frames)]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub(crate) fn run() {
    #[cfg(all(desktop, target_os = "linux"))]
    std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");

    #[cfg(all(desktop, target_os = "linux"))]
    {
        // Force local VFS to prevent D-Bus deadlocks in AppImages on modern Linux
        if std::env::var("APPIMAGE").is_ok() {
            std::env::set_var("GIO_USE_VFS", "local");
        }
    }

    let builder = tauri::Builder::default();
    let builder = super::add_commands_middleware(builder);
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // A second start of the app lands here while it runs, including one
            // from a payment link opened in another app.
            show_main_window(app);
            if crate::payment_link::inbox::offer(argv) {
                let _ = app.emit(crate::payment_link::inbox::EVENT, ());
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_clipboard_manager::init());

    let app = builder
        .setup(|app| {
            #[cfg(desktop)]
            build_tray_menu(app).unwrap();

            // #[cfg(desktop)]
            create_main_window(app.app_handle());
            let data_dir = app
                .path()
                .app_config_dir()
                .expect("failed to get app data dir");

            let config = tauri::async_runtime::block_on(async {
                let config = crate::config::Config::new(&data_dir).await.unwrap();

                crate::rpc_client::node_rpc_client()
                    .set_rest_server(config.get_remote_rest().await.unwrap());

                // The log page shows Debug lines only on demand. RUST_LOG=trace
                // adds single steps, such as those of each block.
                let level = std::env::var("RUST_LOG").unwrap_or("debug".to_string());
                crate::logger::setup_logger(&level);
                info!(
                    "{APP_NAME} {} ({}) started on network {} with {}",
                    env!("CARGO_PKG_VERSION"),
                    env!("git_commit"),
                    config.get_network().await.unwrap(),
                    node_name(&config.get_remote_rest().await.unwrap())
                );

                config
            });

            let persist_store = tauri::async_runtime::block_on(
                crate::session_store::persist::PersisStore::new(&data_dir),
            )
            .unwrap();
            crate::service::manage(persist_store);

            crate::service::manage(Arc::new(config));

            #[cfg(desktop)]
            crate::payment_link::inbox::offer(
                std::env::args_os().filter_map(|arg| arg.into_string().ok()),
            );
            // Only release builds take the links at start, so running a
            // development build does not move them.
            #[cfg(all(desktop, not(debug_assertions)))]
            tauri::async_runtime::spawn(crate::payment_link::handler::check_at_start());
            let memstore = Memstore::new();
            crate::service::manage(memstore);

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    //store app handle
    {
        let apphandle = app.app_handle().clone();

        crate::service::manage(apphandle);
    }

    #[cfg(desktop)]
    tauri::async_runtime::spawn(async {
        match tokio::signal::ctrl_c().await {
            Ok(()) => {
                async_before_exit().await;
                std::process::exit(0)
            }
            Err(err) => {
                eprintln!("Unable to listen for shutdown signal: {}", err);
                // we also shut down in case of error
                std::process::exit(1)
            }
        }
    });

    #[allow(unused_variables)]
    app.run(|app, event| match event {
        tauri::RunEvent::ExitRequested { api, .. } => {
            #[cfg(target_os = "macos")]
            let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            api.prevent_exit();
        }
        tauri::RunEvent::Exit => before_exit(),
        _ => {}
    })
}

fn before_exit() {
    tauri::async_runtime::block_on(async_before_exit());
}

async fn async_before_exit() {
    println!("Received shutdown signal");
    let app = crate::service::get_state::<tauri::AppHandle>();
    if let Err(e) = stop_rpc_server().await {
        crate::service::app::error_dialog(&app, &format!("Failed to stop rpc server: {e}"));
    }

    println!("gracefully shutdown");
}

/// Brings the main window to the front, creating it again if it was closed.
#[cfg(desktop)]
fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else {
        create_main_window(app);
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
}

#[cfg(desktop)]
fn create_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let builder =
        tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
            .title(APP_NAME)
            .inner_size(1160.0, 700.0)
            .min_inner_size(860.0, 630.0)
            .resizable(true)
            .visible(false)
            // The navy of the lock screen the app starts on, so no white shows first.
            .background_color(tauri::window::Color(20, 20, 50, 255))
            .decorations(true)
            .shadow(true);
    // The taskbar, the window switcher and screen readers use the title; the
    // macOS overlay title bar would also draw it over the page.
    #[cfg(target_os = "macos")]
    let builder = builder.hidden_title(true);
    let window = builder.build();

    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);

    if let Ok(window) = window {
        #[cfg(target_os = "macos")]
        let _ = window.set_title_bar_style(tauri::TitleBarStyle::Overlay);
        #[cfg(not(target_os = "macos"))]
        let _ = window.set_decorations(false);
        setup_window(&window);
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(mobile)]
fn create_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
        .build()
        .unwrap();
}

#[cfg(desktop)]
fn setup_window<R: tauri::Runtime>(_window: &tauri::WebviewWindow<R>) {
    #[cfg(debug_assertions)] // only include this code on debug builds
    {
        _window.open_devtools();
    }

    #[cfg(any(windows, target_os = "macos"))]
    let _ = _window.set_shadow(true);
}

#[cfg(desktop)]
fn build_tray_menu(app: &mut App) -> anyhow::Result<()> {
    let show = MenuItemBuilder::with_id(MENUITEM_SHOW, MENUITEM_SHOW).build(app)?;
    let copy_addr = MenuItemBuilder::with_id(MENUITEM_COPY_ADDR, MENUITEM_COPY_ADDR).build(app)?;
    let quit = MenuItemBuilder::with_id(MENU_ITEM_QUIT, MENU_ITEM_QUIT);
    // Windows menu accelerators take only Ctrl, Alt and Shift.
    #[cfg(not(windows))]
    let quit = quit.accelerator("Cmd+Q");
    let quit = quit.build(app)?;

    let menu = MenuBuilder::new(app)
        .items(&[&show, &copy_addr, &quit])
        .build()?;

    let _tray = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .icon(Image::from_bytes(include_bytes!("../icons/tray.png")).unwrap())
        .tooltip(APP_NAME)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            MENUITEM_SHOW => {
                show_main_window(app);
            }
            MENU_ITEM_QUIT => {
                before_exit();
                std::process::exit(0);
            }
            MENUITEM_COPY_ADDR => tauri::async_runtime::block_on(async {
                if let Ok(addr) = get_server_url().await {
                    use tauri_plugin_clipboard_manager::ClipboardExt;
                    match app.clipboard().write_text(addr.clone()) {
                        Ok(_) => {}
                        Err(e) => {
                            error!("Could not copy the address of the local API: {e}");
                        }
                    }
                }
            }),
            _ => (),
        })
        .on_tray_icon_event(|_tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = crate::service::get_state::<tauri::AppHandle>();
                show_main_window(&app);
            }
        })
        .build(app)?;

    Ok(())
}

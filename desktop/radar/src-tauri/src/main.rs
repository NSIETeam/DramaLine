#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{io::{BufRead,BufReader},process::{Child,Command,Stdio},sync::Mutex};
use tauri::{Manager,WebviewUrl,WebviewWindowBuilder};

struct Worker(Mutex<Child>);
impl Drop for Worker {
    fn drop(&mut self) {
        if let Ok(child) = self.0.get_mut() {let _ = child.kill();let _ = child.wait();}
    }
}
fn main() {
    tauri::Builder::default().setup(|app| {
        let dir=if cfg!(target_os="macos"){app.path().resource_dir()?.join("runtime")}else{std::env::current_exe()?.parent().ok_or("No app path")?.join("runtime")};
        let mut cmd=Command::new(dir.join(if cfg!(windows){"node.exe"}else{"node"}));
        #[cfg(windows)] {use std::os::windows::process::CommandExt;cmd.creation_flags(0x08000000);}
        let mut child=cmd.current_dir(&dir).args(["server.mjs","--child"]).env("RADAR_PORT","0")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
        let mut line=String::new();
        let mut reader=BufReader::new(child.stdout.take().ok_or("No service pipe")?);
        app.manage(Worker(Mutex::new(child)));
        reader.read_line(&mut line)?;
        let url:tauri::Url=line.trim().parse()?;
        if url.scheme()!="http" || url.host_str()!=Some("127.0.0.1") || url.port().is_none(){return Err("Invalid local service".into())}
        let origin=url.origin();
        let smoke = std::env::args().any(|v|v=="--smoke");
        WebviewWindowBuilder::new(app,"main",WebviewUrl::External(url))
            .on_page_load(move |web, payload| {
                if smoke && matches!(payload.event(),tauri::webview::PageLoadEvent::Finished) {
                    let w=web.clone();
                    let _=web.eval("setTimeout(()=>{const n=document.querySelectorAll('#board tbody tr').length;document.title='RADAR '+n+' '+document.querySelector('#offline').checked+' '+document.querySelector('#historyCount').textContent},900)");
                    std::thread::spawn(move || {std::thread::sleep(std::time::Duration::from_secs(3));if let Some(window)=w.get_webview_window("main"){println!("{}",window.title().unwrap_or_default());let _=window.close();}});
                }
            })
            .on_document_title_changed(move |_,title|{if smoke {println!("{}",title);}})
            .title("红果研究台").inner_size(1120.,760.).min_inner_size(480.,500.)
            .on_navigation(move |dest|dest.origin()==origin).build()?;
        Ok(())
    }).run(tauri::generate_context!()).expect("Unable to start Hongguo Radar");
}

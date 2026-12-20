use std::ffi::OsStr;
use std::process::Command;

/// 后台查询只读取进程输出，不应抢走画布焦点或打开控制台。
pub(super) fn command(program: impl AsRef<OsStr>) -> Command {
    let command = Command::new(program);
    #[cfg(windows)]
    let command = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut command = command;
        command.creation_flags(CREATE_NO_WINDOW);
        command
    };
    command
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn query_child_has_no_console() {
        const CHILD: &str = "HUAYI_TEST_BACKGROUND_QUERY_CHILD";
        if std::env::var_os(CHILD).is_some() {
            #[link(name = "kernel32")]
            extern "system" {
                fn GetConsoleWindow() -> *mut std::ffi::c_void;
            }
            // SAFETY: 只查询当前测试子进程的控制台句柄，不解引用返回值。
            assert!(unsafe { GetConsoleWindow() }.is_null());
            println!("no console attached");
            return;
        }

        let output = super::command(std::env::current_exe().unwrap())
            .args(["query_child_has_no_console", "--nocapture"])
            .env(CHILD, "1")
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        assert!(String::from_utf8_lossy(&output.stdout).contains("no console attached"));
    }
}

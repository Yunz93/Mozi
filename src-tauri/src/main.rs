// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cli;

fn main() -> std::process::ExitCode {
    if let Some(code) = cli::try_run() {
        return code;
    }
    app_lib::run();
    std::process::ExitCode::SUCCESS
}

fn main() {
    // The exe's own icon is compiled in once and cached; a new icon must rebuild it.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}

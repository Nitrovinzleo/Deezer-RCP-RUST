fn main() {
    #[cfg(windows)]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("assets/app.ico");
        res.set("ProductName", "Deezer Discord RPC");
        res.set("FileDescription", "Deezer Discord RPC (Rust)");
        res.compile().expect("Failed to compile Windows resources");
    }
}

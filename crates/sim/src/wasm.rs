//! Plain wasm32 exports and nothing else: no wasm-bindgen, so the module is the same bytes
//! whoever loads it, and the glue is twenty lines of JavaScript (lib/sim/wasm.ts).
//!
//! - `alloc(n)` gives the caller n bytes to write a request into.
//! - `call(ptr, n)` handles a JSON command; `bake(ptr, n)` returns raw terrain grids.
//!   Both return a pointer to `[u32 length (LE)][bytes]`, valid until the next call.

use crate::api::Engine;
use std::cell::RefCell;

thread_local! {
    static ENGINE: RefCell<Engine> = RefCell::new(Engine::new());
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn respond(bytes: &[u8]) -> *const u8 {
    OUT.with(|o| {
        let mut o = o.borrow_mut();
        o.clear();
        o.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
        o.extend_from_slice(bytes);
        o.as_ptr()
    })
}

/// # Safety
/// The returned buffer is owned by the caller until passed to `dealloc`.
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

/// # Safety
/// `p` and `n` must come from one `alloc` call.
#[no_mangle]
pub unsafe extern "C" fn dealloc(p: *mut u8, n: usize) {
    drop(Vec::from_raw_parts(p, 0, n.max(1)));
}

/// # Safety
/// `p..p+n` must be a UTF-8 JSON request written into memory from `alloc`.
#[no_mangle]
pub unsafe extern "C" fn call(p: *const u8, n: usize) -> *const u8 {
    let req = core::slice::from_raw_parts(p, n);
    let out = match core::str::from_utf8(req) {
        Ok(s) => ENGINE.with(|e| e.borrow_mut().handle(s)),
        Err(_) => "{\"error\":\"request is not UTF-8\"}".to_string(),
    };
    respond(out.as_bytes())
}

#[derive(serde::Deserialize)]
struct BakeReq {
    course: String,
    hole: u32,
    x0: f64,
    z0: f64,
    nx: usize,
    nz: usize,
    step: f64,
}

/// Height (f32, LE) for every grid point, then the surface (u8) for every grid point,
/// row by row (z outer, x inner). Empty on a bad request.
///
/// # Safety
/// As for `call`.
#[no_mangle]
pub unsafe extern "C" fn bake(p: *const u8, n: usize) -> *const u8 {
    let req = core::slice::from_raw_parts(p, n);
    let r: Option<BakeReq> = core::str::from_utf8(req).ok().and_then(|s| serde_json::from_str(s).ok());
    let bytes = r
        .and_then(|r| ENGINE.with(|e| e.borrow_mut().bake(&r.course, r.hole, r.x0, r.z0, r.nx, r.nz, r.step)))
        .unwrap_or_default();
    respond(&bytes)
}

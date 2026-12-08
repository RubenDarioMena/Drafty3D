//! Headless JavaScript bindings for SolidCraft's command engine.
#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::unimplemented, clippy::todo, clippy::unreachable)]
#![forbid(unsafe_code)]

use js_sys::{Array, Float32Array, Object, Reflect, Uint8Array, Uint32Array};
use serde_json::Value;
use solidcraft_doc::display_quality::DisplayQuality;
use solidcraft_engine::Session;
use wasm_bindgen::prelude::*;

/// A single in-memory SolidCraft design controlled through the command registry.
#[wasm_bindgen]
pub struct CadEngine {
    session: Session,
}

#[wasm_bindgen]
impl CadEngine {
    /// Start an empty design session.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self { session: Session::default() }
    }

    /// Execute a registered command and return its JSON result.
    #[wasm_bindgen(js_name = execute)]
    pub fn execute_js(&mut self, id: &str, params_json: &str) -> Result<String, JsValue> {
        let params: Value = serde_json::from_str(params_json).map_err(js_error)?;
        let result = self.session.execute(id, &params).map_err(js_error)?;
        serde_json::to_string(&result).map_err(js_error)
    }

    /// Undo the latest design edit.
    pub fn undo(&mut self) -> Result<String, JsValue> {
        self.execute_command("edit.undo", "{}")
    }

    /// Redo the latest undone design edit.
    pub fn redo(&mut self) -> Result<String, JsValue> {
        self.execute_command("edit.redo", "{}")
    }

    /// Return command ids and their registry documentation, optionally filtered by text.
    #[wasm_bindgen(js_name = listCommands)]
    pub fn list_commands(&self, filter: Option<String>) -> String {
        let filter = filter.unwrap_or_default().to_lowercase();
        let commands: Vec<Value> = solidcraft_engine::command_specs()
            .into_iter()
            .filter(|command| {
                filter.is_empty()
                    || command.id.to_lowercase().contains(&filter)
                    || command.label.to_lowercase().contains(&filter)
                    || command.params.to_lowercase().contains(&filter)
            })
            .map(|command| {
                serde_json::json!({
                    "id": command.id,
                    "label": command.label,
                    "params": command.params,
                    "tab": command.tab,
                    "panel": command.panel,
                    "shortcut": command.shortcut,
                    "planned": command.planned,
                })
            })
            .collect();
        serde_json::to_string(&commands).unwrap_or_else(|_| "[]".to_owned())
    }

    /// Return one exact export mesh per visible world body, in millimetres.
    pub fn meshes(&self) -> Result<Array, JsValue> {
        let bodies = self.session.world_state().map_err(js_error)?;
        let meshes = Array::new();
        for body in bodies.bodies.iter().filter(|body| self.session.body_visible(&body.name)) {
            let mesh = solidcraft_io::export_mesh(&body.body).map_err(js_error)?;
            append_mesh(&meshes, &body.name, &mesh)?;
        }
        Ok(meshes)
    }

    /// Return the cached coarse viewport mesh for interactive display.
    #[wasm_bindgen(js_name = displayMeshes)]
    pub fn display_meshes(&self) -> Result<Array, JsValue> {
        let bodies = self.session.world_state().map_err(js_error)?;
        let meshes = Array::new();
        for body in bodies.bodies.iter().filter(|body| self.session.body_visible(&body.name)) {
            let mesh = match body.plan_mesh_at(DisplayQuality::Coarse) {
                Some(mesh) => mesh,
                None => body.mesh(),
            };
            append_mesh(&meshes, &body.name, &mesh)?;
        }
        Ok(meshes)
    }

    /// Export bodies as the bytes of one file, for sharing from a device with no file paths.
    /// `format` is an extension or name (`step`, `stp`, `iges`, `stl`, `stla`, `obj`, `3mf`);
    /// `bodies` names the bodies to write, every body when empty or omitted.
    #[wasm_bindgen(js_name = exportBytes)]
    pub fn export_bytes(&self, format: &str, bodies: Option<Vec<String>>) -> Result<Uint8Array, JsValue> {
        let format = solidcraft_io::Format::from_name(format).map_err(js_error)?;
        let state = self.session.world_state().map_err(js_error)?;
        let bytes = solidcraft_io::export(&state, &bodies.unwrap_or_default(), format, "design").map_err(js_error)?;
        Ok(Uint8Array::from(bytes.as_slice()))
    }

    /// Save the authoritative design as SolidCraft's plain JSON design format.
    #[wasm_bindgen(js_name = saveDesign)]
    pub fn save_design(&self) -> Result<String, JsValue> {
        let design = self.session.design();
        let bytes = solidcraft_io::write_design(&design).map_err(js_error)?;
        String::from_utf8(bytes).map_err(js_error)
    }

    /// Replace this session with a design read by SolidCraft's normal design reader.
    #[wasm_bindgen(js_name = loadDesign)]
    pub fn load_design(&mut self, json: &str) -> Result<(), JsValue> {
        let design = solidcraft_io::read_design(json.as_bytes()).map_err(js_error)?;
        self.session = Session::new(design);
        Ok(())
    }
}

impl CadEngine {
    fn execute_command(&mut self, id: &str, params_json: &str) -> Result<String, JsValue> {
        self.execute_js(id, params_json)
    }
}

fn set_property(object: &Object, key: &str, value: JsValue) -> Result<(), JsValue> {
    let stored = Reflect::set(object.as_ref(), &JsValue::from_str(key), &value)?;
    if stored { Ok(()) } else { Err(JsValue::from_str("could not populate mesh result")) }
}

fn append_mesh(meshes: &Array, name: &str, mesh: &solidcraft_geom::Mesh) -> Result<(), JsValue> {
    let mut positions = Vec::with_capacity(mesh.positions.len().saturating_mul(3));
    for point in &mesh.positions {
        positions.extend([point.x as f32, point.y as f32, point.z as f32]);
    }
    let mut normals = Vec::with_capacity(mesh.normals.len().saturating_mul(3));
    for normal in &mesh.normals {
        normals.extend([normal.x as f32, normal.y as f32, normal.z as f32]);
    }
    let mut indices = Vec::with_capacity(mesh.triangles.len().saturating_mul(3));
    for triangle in &mesh.triangles {
        indices.extend(triangle);
    }

    let item = Object::new();
    set_property(&item, "name", JsValue::from_str(name))?;
    set_property(&item, "positions", Float32Array::from(positions.as_slice()).into())?;
    set_property(&item, "normals", Float32Array::from(normals.as_slice()).into())?;
    set_property(&item, "indices", Uint32Array::from(indices.as_slice()).into())?;
    meshes.push(item.as_ref());
    Ok(())
}

fn js_error(error: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&error.to_string())
}

"""Run with blender --background --python render.py on the authorized GPU worker."""
import bpy

bpy.ops.wm.read_factory_settings(use_empty=False)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "GPU"
scene.cycles.samples = 4
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "CUDA"
prefs.get_devices()
devices = [device for device in prefs.devices if device.type == "CUDA"]
if not devices:
    raise RuntimeError("A CUDA device is required for this smoke scene")
for device in prefs.devices:
    device.use = device in devices
scene.render.resolution_x = scene.render.resolution_y = 64
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = "//result.png"
bpy.ops.render.render(write_still=True)

"""Package this dependency-free extension as an installable VSIX."""

import json
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
with (ROOT / "package.json").open(encoding="utf-8") as file:
    extension = json.load(file)

vsix_namespace = "http://schemas.microsoft.com/developer/vsx-schema/2011"
content_types_namespace = "http://schemas.openxmlformats.org/package/2006/content-types"

manifest = ET.Element("PackageManifest", {"Version": "2.0.0", "xmlns": vsix_namespace})
metadata = ET.SubElement(manifest, "Metadata")
ET.SubElement(
    metadata,
    "Identity",
    Id=extension["name"],
    Version=extension["version"],
    Language="en-US",
    Publisher=extension["publisher"],
)
ET.SubElement(metadata, "DisplayName").text = extension["displayName"]
ET.SubElement(metadata, "Description", {"xml:space": "preserve"}).text = extension["description"]
ET.SubElement(metadata, "Categories").text = ",".join(extension["categories"])
properties = ET.SubElement(metadata, "Properties")
ET.SubElement(properties, "Property", Id="Microsoft.VisualStudio.Code.Engine", Value=extension["engines"]["vscode"])
ET.SubElement(properties, "Property", Id="Microsoft.VisualStudio.Code.ExtensionDependencies", Value="")
targets = ET.SubElement(manifest, "Installation")
ET.SubElement(targets, "InstallationTarget", Id="Microsoft.VisualStudio.Code")
ET.SubElement(manifest, "Dependencies")
assets = ET.SubElement(manifest, "Assets")
ET.SubElement(assets, "Asset", Type="Microsoft.VisualStudio.Code.Manifest", Path="extension/package.json", Addressable="true")
ET.SubElement(assets, "Asset", Type="Microsoft.VisualStudio.Services.Content.Details", Path="extension/README.md", Addressable="true")

content_types = ET.Element("Types", {"xmlns": content_types_namespace})
for suffix, content_type in {
    "vsixmanifest": "text/xml",
    "json": "application/json",
    "js": "application/javascript",
    "md": "text/markdown",
}.items():
    ET.SubElement(content_types, "Default", Extension=suffix, ContentType=content_type)

asset_dir = ROOT.parent / "skills" / "c-definition-navigator" / "assets"
asset_dir.mkdir(parents=True, exist_ok=True)
package = asset_dir / f"c-definition-navigator-{extension['version']}.vsix"
files = [ROOT / "package.json", ROOT / "README.md", *sorted((ROOT / "src").glob("*.js"))]
with ZipFile(package, "w", compression=ZIP_DEFLATED) as archive:
    archive.writestr("extension.vsixmanifest", ET.tostring(manifest, encoding="utf-8", xml_declaration=True))
    archive.writestr("[Content_Types].xml", ET.tostring(content_types, encoding="utf-8", xml_declaration=True))
    for file in files:
        archive.write(file, "extension/" + file.relative_to(ROOT).as_posix())

print(package)

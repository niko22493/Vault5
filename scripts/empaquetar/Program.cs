// empaquetar <carpeta de la aplicación> <paquete de salida>
//
// Crea el paquete y lo vuelve a abrir para comprobarlo: estructura, sumas, programas y que cada
// fichero ha salido igual que entró.
using LibProsperoPkg;
using LibProsperoPkg.Content;
using LibProsperoPkg.PKG;

if (args.Length != 2)
{
    Console.Error.WriteLine("Uso: empaquetar <carpeta de la aplicación> <paquete de salida>");
    return 2;
}
var source = Path.GetFullPath(args[0]);
var output = Path.GetFullPath(args[1]);
var problems = new List<string>();

var result = ProsperoPackageBuilder.Build(new ProsperoBuildOptions { SourceFolder = source, OutputPath = output }, Console.WriteLine);
foreach (var warning in result.Warnings) Console.WriteLine($"Aviso: {warning}");

void Review(string title, ProsperoAcceptanceReport report)
{
    Console.WriteLine($"{title}: {(report.Accepted ? "correcta" : "con errores")}");
    if (report.Accepted) return;
    problems.AddRange(report.Checks.Select(check => $"{title}, {check.Status}: {check.Name}: {check.Detail}"));
}
Review("Estructura", ProsperoPkgValidator.Validate(output));
Review("Integridad", ProsperoPkgValidator.VerifyChecksums(output));

using (var package = ProsperoPackageReader.Open(output, ProsperoExtractionKey.None))
{
    var ready = ProsperoLaunchReadiness.InspectPackage(package);
    problems.AddRange(ready.Issues.Select(issue => $"Programas: {issue}"));
    if (!ready.IsLaunchReady) problems.Add("Programas: la consola no podría abrirlos");

    var packed = package.Files.Select(file => file.RelativePath.TrimStart('/')).ToHashSet();
    var same = 0;
    foreach (var file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
    {
        var name = Path.GetRelativePath(source, file).Replace('\\', '/');
        // Los datos del sistema van en la cabecera del paquete, no entre los ficheros.
        if (name.StartsWith("sce_sys/")) continue;
        if (!packed.Contains(name)) { problems.Add($"Falta {name}"); continue; }
        // Los programas de la aplicación se firman. Los payloads (.elf) deben quedar intactos.
        if (name == "eboot.bin" || name.EndsWith(".prx")) continue;
        using var copy = new MemoryStream();
        package.CopyTo(name, copy);
        if (copy.ToArray().AsSpan().SequenceEqual(File.ReadAllBytes(file))) same++;
        else problems.Add($"Ha cambiado {name}");
    }
    Console.WriteLine($"Contenido: {same} ficheros idénticos");
}

if (problems.Count > 0)
{
    foreach (var problem in problems) Console.Error.WriteLine(problem);
    File.Delete(output);
    return 1;
}
Console.WriteLine($"Paquete listo: {output}, {new FileInfo(output).Length:N0} bytes");
return 0;

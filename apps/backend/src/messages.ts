/** Traducción al inglés de los textos del servidor. La clave es el texto en español del código. */
export const ENGLISH: Record<string, string> = {
  // Lo que no existe
  '{0} no existe.': "{0} doesn't exist.",
  'El juego': 'The game',
  'El paquete': 'The package',
  'El origen': 'The source',
  'La imagen': 'The image',
  'El fichero': 'The file',
  'La página': 'The page',
  'La actualización': 'The update',
  'La colección': 'The collection',
  'La consola': 'The console',
  'La cuenta': 'The account',
  'El trabajo': 'The job',
  'La copia': 'The backup',
  'La ruta no existe.': "The route doesn't exist.",
  'Error interno del servidor.': 'Internal server error.',

  // Catálogo e imágenes
  'El SHA-256 tiene 64 caracteres hexadecimales.': 'A SHA-256 hash has 64 hexadecimal characters.',
  'La imagen debe ser PNG o JPEG, de 4 MB y 5 megapíxeles como máximo.':
    'The image must be a PNG or JPEG of up to 4 MB and 5 megapixels.',
  'Cada juego admite {0} capturas. Quita alguna antes de añadir otra.':
    'Each game can have {0} screenshots. Remove one before adding another.',
  'El enlace de la imagen ha caducado.': 'The image link has expired.',
  'El enlace del tráiler ha caducado.': 'The trailer link has expired.',
  'El servidor no ha podido conectar con PlayStation Store.':
    "The server couldn't connect to PlayStation Store.",
  'Guardar imágenes y tráilers': 'Save images and trailers',
  'Guardando imágenes': 'Saving images',
  'Guardando el tráiler': 'Saving the trailer',
  'Guardando el tráiler de {0}': 'Saving the trailer for {0}',
  '{0} de {1} ficheros guardados': '{0} of {1} files saved',
  '{0}. Los demás se ven de PlayStation Store.': '{0}. The rest are viewed from PlayStation Store.',
  'Elige al menos una regla.': 'Choose at least one rule.',
  '«{0}» tendría más de {1} géneros. No se ha cambiado ningún juego.':
    '“{0}” would have more than {1} genres. No game has been changed.',
  'Una colección automática no tiene juegos elegidos a mano.':
    "An automatic collection doesn't have games chosen by hand.",
  'Nuevo desde tu última visita': 'New since your last visit',
  'El enlace del paquete ha caducado.': 'The package link has expired.',
  'Este juego no es un paquete. Actualiza la tienda de la consola para instalarlo.':
    'This game is not a package. Update the store on your console to install it.',
  'El rango solicitado no existe.': "The requested range doesn't exist.",
  'El origen no permite instalar mientras se descarga.':
    "The source doesn't allow installing while downloading.",
  'El origen no dice cuánto ocupa el fichero.': "The source doesn't report the file size.",
  'La carpeta del juego tiene demasiados ficheros.': 'The game folder has too many files.',
  'Ese paquete es una actualización o un DLC. Añádelo desde la ficha de su juego.':
    "That package is an update or DLC. Add it from its game's page.",
  'Ese paquete ya está en la biblioteca como juego. Asócialo desde su propia ficha.':
    'That package is already in the library as a game. Link it from its own page.',
  'Un juego no se puede asociar a sí mismo.': "A game can't be linked to itself.",
  'Una actualización o un DLC tiene que ser un paquete, no una imagen ni una carpeta.':
    'An update or DLC must be a package, not a disk image or a folder.',
  'Un origen HTTP no se puede escanear. Añade cada juego indicando su ruta.':
    "An HTTP source can't be scanned. Add each game by its path.",
  'Añadidos recientemente': 'Recently added',
  'Quizá te guste': 'You might like',
  'Mejor valorados': 'Top rated',

  'El firmware se escribe como 10.40.': 'Write the firmware like 10.40.',

  // Trabajos
  'En espera': 'Waiting',
  'En marcha': 'Running',
  Cancelado: 'Cancelled',
  'Escanear {0}': 'Scan {0}',
  'Buscando juegos: {0} encontrados': 'Looking for games: {0} found',
  'Leyendo {0}': 'Reading {0}',
  '{0} paquetes en el catálogo': '{0} packages in the catalogue',
  '{0} nuevos': '{0} new',
  '{0} ya no están en el origen': '{0} no longer in the source',
  '{0} no se pudieron leer': "{0} couldn't be read",
  '{0} carpetas no se pudieron abrir': "{0} folders couldn't be opened",
  'No se pueden descifrar las credenciales de «{0}» porque ha cambiado VAULT5_SECRET_KEY. Vuelve a escribirlas en Orígenes.':
    'The credentials of “{0}” can’t be decrypted because VAULT5_SECRET_KEY has changed. Enter them again in Sources.',
  'No hay ningún paquete en el origen. Comprueba que el disco está conectado; el catálogo no ha cambiado.':
    'There are no packages in the source. Check that the disk is connected; the catalogue has not changed.',
  'Buscar ficha de {0}': 'Look up {0}',
  'Buscar fichas': 'Look up game info',
  'Consultando PlayStation Store': 'Checking PlayStation Store',
  'No se ha encontrado ese juego en PlayStation Store.':
    "That game wasn't found in PlayStation Store.",
  'Ficha de {0}': 'Info for {0}',
  'Buscando {0}': 'Looking up {0}',
  '{0} de {1} fichas encontradas': 'Found info for {0} of {1} games',
  'La búsqueda de fichas está desactivada con VAULT5_GAME_INFO.':
    'Game info lookup is turned off with VAULT5_GAME_INFO.',
  'PlayStation Store ha limitado las consultas. Espera unos minutos y vuelve a buscar.':
    'PlayStation Store is limiting requests. Wait a few minutes and try again.',
  'PlayStation Store respondió con un error (HTTP {0}).':
    'PlayStation Store returned an error (HTTP {0}).',
  'Solo se puede verificar un paquete o una imagen.':
    'Only a package or a disk image can be verified.',
  'Verificar {0}': 'Verify {0}',
  'Calculando SHA-256': 'Calculating SHA-256',
  'Lectura incompleta: {0} de {1} bytes.': 'Incomplete read: {0} of {1} bytes.',
  'El hash no coincide. Calculado: {0}': "The hash doesn't match. Calculated: {0}",
  'Hash calculado y guardado': 'Hash calculated and saved',
  'El hash coincide': 'The hash matches',

  // Cuentas y consolas
  'La cuenta ya no existe.': 'The account no longer exists.',
  'El código no es válido o ha caducado.': 'The code is not valid or has expired.',
  'Demasiados intentos fallidos. Espera un minuto.': 'Too many failed attempts. Wait a minute.',
  'El usuario o la contraseña no son correctos.': 'The username or password is incorrect.',
  'Inicia sesión para continuar.': 'Sign in to continue.',
  'Esto se hace desde el navegador, no desde la consola.':
    'This is done from the browser, not from the console.',
  'Esta acción necesita una cuenta de administrador.':
    'This action needs an administrator account.',
  'Esta ruta es solo para la consola.': 'This route is only for the console.',
  'La cuenta de {0} no puede ver este juego. Cámbialo en Cuentas.':
    "The account {0} can't see this game. Change it in Accounts.",
  'Elige al menos un paquete.': 'Choose at least one package.',
  'El fichero ya no está en su origen. Escanéalo si lo has vuelto a poner.':
    'The file is no longer in its source. Scan it if you have put it back.',
  'El fichero no coincide con su hash de referencia. Revísalo antes de instalarlo.':
    "The file doesn't match its reference hash. Check it before installing.",
  'Ya hay una cuenta con ese nombre.': 'There is already an account with that name.',
  'Tiene que quedar al menos un administrador.': 'There must be at least one administrator.',
  'La consola no está conectada. Abre Vault5 en ella y vuelve a probar.':
    'The console is not connected. Open Vault5 on it and try again.',
  'La consola tiene demasiadas peticiones pendientes.':
    'The console has too many pending requests.',
  'El usuario admite letras, números, puntos y guiones.':
    'Usernames can have letters, numbers, dots and dashes.',
  'La contraseña debe tener al menos 8 caracteres.':
    'The password must have at least 8 characters.',
  'La contraseña es demasiado larga.': 'The password is too long.',
  'Cambia la contraseña de ejemplo.': 'Change the example password.',

  // Copias de seguridad
  'Falta el fichero de la copia.': 'The backup file is missing.',
  'La copia está dañada.': 'The backup is damaged.',
  'El fichero no es una copia de Vault5.': 'The file is not a Vault5 backup.',
  'El fichero no es una copia de Vault5, o está dañado.':
    'The file is not a Vault5 backup, or it is damaged.',
  'La copia es de una versión de Vault5 más reciente. Actualiza antes el servidor.':
    'The backup is from a newer version of Vault5. Update the server first.',
  'El fichero es demasiado grande.': 'The file is too large.',
  'Hay trabajos en marcha. Espera a que terminen o cancélalos antes de restaurar.':
    'There are jobs running. Wait for them to finish or cancel them before restoring.',

  // Arranque
  'Configuración no válida:\n{0}': 'Invalid configuration:\n{0}',
  'Falta {0}. Consulta .env.example.': '{0} is missing. See .env.example.',
  '{0} debe tener al menos 32 caracteres.': '{0} must have at least 32 characters.',
  'Cambia el valor de ejemplo de {0}.': 'Change the example value of {0}.',
  'Falta VAULT5_ADMIN_PASSWORD: la contraseña del administrador, de al menos 8 caracteres.':
    'VAULT5_ADMIN_PASSWORD is missing: the administrator password, with at least 8 characters.',
  'La base de datos es de una versión de Vault5 más reciente que esta.':
    'The database is from a newer version of Vault5 than this one.',

  // Avisos
  'Juego nuevo': 'New game',
  '{0} juegos nuevos': '{0} new games',
  '{0} y {1} más': '{0} and {1} more',
  'Instalación terminada': 'Installation finished',
  'Instalación fallida': 'Installation failed',
  '{0}, en {1}': '{0} on {1}',
  'Los avisos funcionan.': 'Notifications are working.',
  'Escribe antes la dirección a la que avisar.': 'Enter the address to notify first.',
  'El servicio de avisos respondió HTTP {0}.': 'The notification service answered HTTP {0}.',
  'No se pudo conectar con el servicio de avisos.': "Couldn't connect to the notification service.",

  // Actualización de la tienda
  'La versión {0} todavía se está publicando. Prueba dentro de unos minutos.':
    'Version {0} is still being published. Try again in a few minutes.',
  'El servidor no ha podido consultar las versiones en GitHub.':
    "The server couldn't check the versions on GitHub.",
  'El servidor no ha podido descargar la actualización de GitHub.':
    "The server couldn't download the update from GitHub.",

  // Orígenes
  'Conexión {0} correcta: {1} elementos en la carpeta.':
    'Connected ({0}): {1} items in the folder.',
  'sin cifrar': 'not encrypted',
  cifrada: 'encrypted',
  'Conexión correcta: {0} elementos en la carpeta.': 'Connected: {0} items in the folder.',
  'Conexión correcta: {0} elementos en la carpeta. {1}': 'Connected: {0} items in the folder. {1}',
  'La huella del servidor coincide.': 'The server fingerprint matches.',
  'Huella sin fijar: {0}': 'Fingerprint not pinned: {0}',
  'La huella del servidor no coincide con la guardada. Recibida: {0}':
    "The server fingerprint doesn't match the saved one. Received: {0}",
  'Formato esperado: SHA256:… (43 caracteres).': 'Expected format: SHA256:… (43 characters).',
  'Indica una contraseña o una clave privada.': 'Enter a password or a private key.',
  'Escribe solo el nombre del recurso compartido.': 'Enter only the name of the share.',
  'Las credenciales van en las cabeceras, no en la URL.':
    'Credentials go in the headers, not in the URL.',
  'No se pueden fijar estas cabeceras: {0}.': "These headers can't be set: {0}.",
  'El servidor responde (HTTP {0}).': 'The server responds (HTTP {0}).',
  'HTTP no permite listar carpetas. Añade cada juego indicando su ruta.':
    "HTTP doesn't allow listing folders. Add each game by its path.",
  'Solo se admiten direcciones HTTP y HTTPS.': 'Only HTTP and HTTPS addresses are allowed.',
  'La dirección de destino no está permitida.': 'The target address is not allowed.',
  '{0} tardó demasiado en responder.': '{0} took too long to respond.',
  'El servidor redirige de HTTPS a HTTP.': 'The server redirects from HTTPS to HTTP.',
  'El servidor remoto ignoró el rango solicitado.':
    'The remote server ignored the requested range.',
  'El servidor remoto redirige demasiadas veces.': 'The remote server redirects too many times.',
  'El servidor remoto rechazó las credenciales.': 'The remote server rejected the credentials.',
  'El fichero no existe en el servidor remoto.': "The file doesn't exist on the remote server.",
  'El servidor remoto respondió HTTP {0}.': 'The remote server responded with HTTP {0}.',
  'El fichero terminó antes de lo esperado.': 'The file ended earlier than expected.',
  'Usuario o contraseña incorrectos.': 'Wrong username or password.',
  'La ruta no existe en el FTP.': "The path doesn't exist on the FTP server.",
  'el FTP {0}': 'the FTP server {0}',
  'El servidor SFTP rechazó las credenciales.': 'The SFTP server rejected the credentials.',
  'La ruta no existe en el SFTP.': "The path doesn't exist on the SFTP server.",
  'El usuario no tiene permiso para leer esa ruta.':
    "The user doesn't have permission to read that path.",
  'el SFTP {0}': 'the SFTP server {0}',
  'La ruta es una carpeta.': 'The path is a folder.',
  'La ruta no existe en el recurso.': "The path doesn't exist in the share.",
  'No existe el recurso «{0}».': 'The share “{0}” doesn’t exist.',
  'el servidor SMB {0}': 'the SMB server {0}',
  'Carpeta accesible: {0} elementos.': 'Folder accessible: {0} items.',
  'La ruta no es un fichero.': 'The path is not a file.',
  'La ruta sale de la biblioteca.': 'The path leaves the library.',
  'La ruta no existe en la biblioteca.': "The path doesn't exist in the library.",
  'El servidor no tiene permiso para leer esa ruta.':
    "The server doesn't have permission to read that path.",
  'la biblioteca local': 'the local library',
  'La ruta contiene caracteres no permitidos.': 'The path has characters that are not allowed.',
  'La ruta no puede salir de la carpeta del origen.': "The path can't leave the source folder.",
  'No se pudo conectar con {0}.': "Couldn't connect to {0}.",
  'Error de {0}: {1}': 'Error from {0}: {1}',
};

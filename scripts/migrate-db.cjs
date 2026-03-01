const fs = require('fs');
const path = require('path');
const os = require('os');

// strictly matches productName in package.json
// Electron default is usually productName or name
const appName = 'LifeManager'; 
const baseDir =
  process.env.APPDATA ||
  (process.platform === 'win32'
    ? path.join(os.homedir(), 'AppData', 'Roaming')
    : (process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')));

if (!baseDir) {
  console.error('No suitable app data directory found (APPDATA/XDG_CONFIG_HOME missing).');
  process.exit(1);
}

const dbPath = path.join(baseDir, appName, 'db.json');

console.log('Migrating database at:', dbPath);

if (!fs.existsSync(dbPath)) {
  console.log('Database not found. Skipping migration.');
  process.exit(0);
}

try {
    const data = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    let changed = false;

    // Migrate Tasks
    if (data.tasks) {
      data.tasks = data.tasks.map(task => {
        let modified = false;
        const newTask = { ...task };

        // Update status
        if (newTask.status === 'in_progress' || newTask.status === 'done') {
            newTask.status = newTask.status === 'done' ? 'completed' : 'todo';
            modified = true;
            changed = true;
        }
        
        // Add missing fields
        if (typeof newTask.timeSpent === 'undefined') {
            newTask.timeSpent = 0;
            modified = true;
            changed = true;
        }
        if (!newTask.updatedAt) {
            newTask.updatedAt = new Date().toISOString();
            modified = true;
            changed = true;
        }
        
        // Remove old fields
        if (newTask.type) {
            delete newTask.type;
            modified = true;
            changed = true;
        }
        if (newTask.dueDate) {
            delete newTask.dueDate;
            modified = true;
            changed = true;
        }

        return newTask;
      });
    }

    // Migrate FocusLogs
    if (data.focusLogs) {
        data.focusLogs = data.focusLogs.map(log => {
            let modified = false;
            const newLog = { ...log };
            
            if (typeof newLog.isConcurrent !== 'undefined') {
                delete newLog.isConcurrent;
                modified = true;
                changed = true;
            }
            
            return newLog;
        });
    }

    if (changed) {
      // Create backup
      fs.copyFileSync(dbPath, dbPath + '.bak');
      console.log('Backup created at:', dbPath + '.bak');
      
      fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));
      console.log('Migration completed successfully.');
    } else {
      console.log('No changes needed.');
    }
} catch (error) {
    console.error('Migration failed:', error);
    process.exit(1);
}
